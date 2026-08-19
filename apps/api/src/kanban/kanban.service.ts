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

    // Com `nome` cifrado (ETP15), buscar por nome deixou de caber no SQL. Sem
    // busca nada muda; com busca, o quadro varre uma janela dos cadastros mais
    // recentes, filtra em memoria e conta a partir do que sobrou — por isso os
    // totais tambem saem da memoria nesse caminho. Ver `cripto/busca.ts`.
    const [totais, clientes] = await Promise.all([
      busca
        ? Promise.resolve(
            [] as Array<{ statusFunil: StatusFunil; _count: { _all: number } }>,
          )
        : prisma.cliente.groupBy({
            by: ['statusFunil'],
            _count: { _all: true },
          }),
      // Uma consulta por coluna manteria o `take` por coluna, mas sao 7 idas ao
      // banco; aqui uma leitura ordenada cobre o quadro inteiro e o corte por
      // coluna acontece na memoria.
      prisma.cliente.findMany({
        orderBy: { atualizadoEm: 'desc' },
        take: busca ? JANELA_DE_BUSCA : COLUNAS.length * CARTOES_POR_COLUNA,
        include: {
          conversas: {
            where: { status: { not: StatusConversa.ENCERRADA } },
            orderBy: { ultimaMensagemEm: 'desc' },
            take: 1,
            select: { id: true, status: true, atendenteId: true },
          },
        },
      }),
    ]);

    const encontrados = busca
      ? clientes.filter((cliente) =>
          combinaComBusca(busca, cliente.nome, cliente.telefone),
        )
      : clientes;

    const porStatus = new Map<StatusFunil, CartaoDoFunil[]>(
      COLUNAS.map((status) => [status, []]),
    );

    const totaisEmMemoria = new Map<StatusFunil, number>();

    for (const cliente of encontrados) {
      totaisEmMemoria.set(
        cliente.statusFunil,
        (totaisEmMemoria.get(cliente.statusFunil) ?? 0) + 1,
      );
    }

    for (const cliente of encontrados) {
      const coluna = porStatus.get(cliente.statusFunil);

      if (!coluna || coluna.length >= CARTOES_POR_COLUNA) {
        continue;
      }

      const conversa = cliente.conversas[0];

      coluna.push({
        clienteId: cliente.id,
        nome: cliente.nome,
        telefone: cliente.telefone,
        origem: cliente.origem,
        tratamento: cliente.tratamento,
        atualizadoEm: cliente.atualizadoEm,
        conversaId: conversa?.id ?? null,
        statusConversa: conversa?.status ?? null,
        atendenteId: conversa?.atendenteId ?? null,
      });
    }

    return COLUNAS.map((status) => ({
      status,
      total: busca
        ? (totaisEmMemoria.get(status) ?? 0)
        : (totais.find((total) => total.statusFunil === status)?._count._all ??
          0),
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
