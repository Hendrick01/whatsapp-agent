import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  RemetenteMensagem,
  StatusConversa,
  StatusEntrega,
  StatusFunil,
  TipoMensagem,
} from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { combinaComBusca, JANELA_DE_BUSCA } from '../cripto/busca';
import { PrismaService } from '../prisma/prisma.service';
import { PrismaEscopado } from '../prisma/tenant';
import { RealtimeGateway } from '../realtime/realtime.gateway';

/**
 * Colunas do funil, na ordem da ETP7.
 *
 * FALTOU e PERDIDO ficam por ultimo de proposito: sao saidas do fluxo, e nao
 * etapas dele. A ETP7 as acrescentou porque a ETP1 pergunta "paciente
 * compareceu?" e essa resposta precisa de lugar.
 */
export const COLUNAS: StatusFunil[] = [
  StatusFunil.NOVO_LEAD,
  StatusFunil.EM_ATENDIMENTO,
  StatusFunil.ORCAMENTO,
  StatusFunil.AGENDADO,
  StatusFunil.CONCLUIDO,
  StatusFunil.FALTOU,
  StatusFunil.PERDIDO,
];

/** Quantos cartoes cada coluna entrega por vez. */
export const CARTOES_POR_COLUNA = 50;

/** Conversa viva do cliente: e por ela que o cartao abre o atendimento. */
const CONVERSA_ABERTA = {
  conversas: {
    where: { status: { not: StatusConversa.ENCERRADA } },
    orderBy: { ultimaMensagemEm: 'desc' },
    take: 1,
    select: { id: true, status: true, atendenteId: true },
  },
} as const;

export interface CartaoDoFunil {
  clienteId: string;
  nome: string | null;
  telefone: string;
  origem: string;
  tratamento: string | null;
  atualizadoEm: Date;
  /** Conversa aberta, quando existe: e por onde o painel abre o atendimento. */
  conversaId: string | null;
  statusConversa: StatusConversa | null;
  atendenteId: string | null;
}

export interface ColunaDoFunil {
  status: StatusFunil;
  /** Total real na coluna, mesmo quando os cartoes vem paginados. */
  total: number;
  cartoes: CartaoDoFunil[];
}

/**
 * Kanban do funil (ETP7).
 *
 * As colunas sao exatamente os valores de `clientes.status_funil` — a ETP7 pede
 * essa correspondencia, e ela evita a fonte de verdade dupla que apareceria se o
 * quadro tivesse um estado proprio.
 *
 * Parte das transicoes ja acontece sozinha: a Fase 5 tira do estado terminal
 * quem volta a falar. O que esta fase acrescenta e a mudanca manual, que e como
 * a clinica registra orcamento enviado, agendamento marcado e desfecho.
 */
@Injectable()
export class KanbanService {
  private readonly logger = new Logger(KanbanService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async quadro(
    autor: UsuarioAutenticado,
    filtros: { busca?: string } = {},
  ): Promise<ColunaDoFunil[]> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const busca = filtros.busca?.trim();

    // Com `nome` cifrado (ETP15), buscar por nome deixou de caber no SQL — os
    // dois caminhos abaixo existem por causa disso. Ver `cripto/busca.ts`.
    return busca ? this.quadroDaBusca(prisma, busca) : this.quadroCompleto(prisma);
  }

  /**
   * Caminho normal: uma consulta por coluna, cada uma com o proprio `take`.
   *
   * Uma leitura unica ordenada por `atualizadoEm` com teto global seria uma ida
   * ao banco em vez de sete, mas as colunas competiriam pelo mesmo teto — e a
   * competicao nao e justa. NOVO_LEAD recebe cadastro novo o tempo todo,
   * enquanto CONCLUIDO e PERDIDO sao estados terminais que ninguem mais toca:
   * eles afundam na ordenacao por recencia e a coluna apareceria vazia com o
   * cabecalho anunciando dezenas de cartoes. Sete consultas indexadas por
   * `[clinicaId, statusFunil, atualizadoEm]` custam menos que a leitura larga
   * que elas substituem, e cada coluna entrega o que promete.
   */
  private async quadroCompleto(
    prisma: PrismaEscopado,
  ): Promise<ColunaDoFunil[]> {
    const [totais, ...colunas] = await Promise.all([
      prisma.cliente.groupBy({ by: ['statusFunil'], _count: { _all: true } }),
      ...COLUNAS.map((status) =>
        prisma.cliente.findMany({
          where: { statusFunil: status },
          orderBy: { atualizadoEm: 'desc' },
          take: CARTOES_POR_COLUNA,
          include: CONVERSA_ABERTA,
        }),
      ),
    ]);

    return COLUNAS.map((status, indice) => ({
      status,
      total:
        totais.find((total) => total.statusFunil === status)?._count._all ?? 0,
      cartoes: colunas[indice].map((cliente) =>
        this.paraCartao(cliente, cliente.conversas[0]),
      ),
    }));
  }

  /**
   * Caminho da busca: varre uma janela dos cadastros mais recentes, decifra e
   * filtra em memoria. Os totais tambem saem da memoria aqui — sao o total do
   * que a busca encontrou, nao o da coluna inteira.
   */
  private async quadroDaBusca(
    prisma: PrismaEscopado,
    busca: string,
  ): Promise<ColunaDoFunil[]> {
    const clientes = await prisma.cliente.findMany({
      orderBy: { atualizadoEm: 'desc' },
      take: JANELA_DE_BUSCA,
      include: CONVERSA_ABERTA,
    });

    const encontrados = clientes.filter((cliente) =>
      combinaComBusca(busca, cliente.nome, cliente.telefone),
    );

    const porStatus = new Map<StatusFunil, CartaoDoFunil[]>(
      COLUNAS.map((status) => [status, []]),
    );
    const totais = new Map<StatusFunil, number>();

    for (const cliente of encontrados) {
      totais.set(cliente.statusFunil, (totais.get(cliente.statusFunil) ?? 0) + 1);

      const coluna = porStatus.get(cliente.statusFunil);

      if (coluna && coluna.length < CARTOES_POR_COLUNA) {
        coluna.push(this.paraCartao(cliente, cliente.conversas[0]));
      }
    }

    return COLUNAS.map((status) => ({
      status,
      total: totais.get(status) ?? 0,
      cartoes: porStatus.get(status) ?? [],
    }));
  }

  /**
   * Move o cartao de coluna.
   *
   * Sem regra de transicao permitida na v1: o quadro e o registro do que a
   * clinica ja sabe, e travar caminhos so faria o atendente registrar errado
   * para conseguir salvar. A mudanca fica no historico da conversa aberta, que e
   * onde alguem vai procurar depois "por que este lead virou perdido".
   */
  async mover(
    autor: UsuarioAutenticado,
    clienteId: string,
    status: StatusFunil,
  ): Promise<CartaoDoFunil> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);

    const cliente = await prisma.cliente.findUnique({
      where: { id: clienteId },
      include: {
        conversas: {
          where: { status: { not: StatusConversa.ENCERRADA } },
          orderBy: { ultimaMensagemEm: 'desc' },
          take: 1,
          select: { id: true, status: true, atendenteId: true },
        },
      },
    });

    if (!cliente) {
      throw new NotFoundException('Cliente nao encontrado');
    }

    if (cliente.statusFunil === status) {
      return this.paraCartao(cliente, cliente.conversas[0]);
    }

    const anterior = cliente.statusFunil;

    const atualizado = await prisma.cliente.update({
      where: { id: clienteId },
      data: { statusFunil: status },
    });

    const conversa = cliente.conversas[0];

    if (conversa) {
      await prisma.mensagem.create({
        data: {
          clinicaId: autor.clinicaId,
          conversaId: conversa.id,
          remetente: RemetenteMensagem.SISTEMA,
          tipo: TipoMensagem.TEXTO,
          texto: `Funil: ${rotulo(anterior)} → ${rotulo(status)} (por ${autor.email}).`,
          statusEntrega: StatusEntrega.INTERNA,
        },
      });
    }

    this.realtime.broadcastParaClinica(autor.clinicaId, 'kanban:cartao-movido', {
      clienteId,
      de: anterior,
      para: status,
      usuarioId: autor.id,
    });

    this.logger.log(
      `Cliente ${clienteId}: ${anterior} -> ${status} (por ${autor.email})`,
    );

    return this.paraCartao({ ...atualizado }, conversa);
  }

  private paraCartao(
    cliente: {
      id: string;
      nome: string | null;
      telefone: string;
      origem: string;
      tratamento: string | null;
      atualizadoEm: Date;
    },
    conversa?: { id: string; status: StatusConversa; atendenteId: string | null },
  ): CartaoDoFunil {
    return {
      clienteId: cliente.id,
      nome: cliente.nome,
      telefone: cliente.telefone,
      origem: cliente.origem,
      tratamento: cliente.tratamento,
      atualizadoEm: cliente.atualizadoEm,
      conversaId: conversa?.id ?? null,
      statusConversa: conversa?.status ?? null,
      atendenteId: conversa?.atendenteId ?? null,
    };
  }
}

/** Rotulos da ETP7, usados na nota de historico. */
export function rotulo(status: StatusFunil): string {
  const rotulos: Record<StatusFunil, string> = {
    [StatusFunil.NOVO_LEAD]: 'Novos Leads',
    [StatusFunil.EM_ATENDIMENTO]: 'Em Atendimento',
    [StatusFunil.ORCAMENTO]: 'Orçamento',
    [StatusFunil.AGENDADO]: 'Agendado',
    [StatusFunil.CONCLUIDO]: 'Concluído',
    [StatusFunil.FALTOU]: 'Faltou',
    [StatusFunil.PERDIDO]: 'Perdido',
  };

  return rotulos[status];
}
