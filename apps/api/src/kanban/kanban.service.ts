import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  MotivoPerda,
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
import { UnidadesService } from '../unidades/unidades.service';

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

type PorUnidade = Prisma.ConversaWhereInput | null;

/**
 * Lote 5: quem atende uma unidade ve os pacientes com alguma conversa que
 * enxerga, e o cartao abre so conversa que ele pode abrir. Paciente sem
 * conversa nenhuma (cadastro feito na mao) nao tem unidade: todos veem, como a
 * conversa sem unidade.
 */
function clientesVisiveis(porUnidade: PorUnidade): Prisma.ClienteWhereInput {
  return porUnidade
    ? { OR: [{ conversas: { none: {} } }, { conversas: { some: porUnidade } }] }
    : {};
}

/**
 * Contato importado de outra plataforma (Lote 10) sem etapa e que ainda nao
 * conversou aqui nao e lead novo: e a base antiga. Fica fora do quadro ate
 * escrever, senao a coluna "novo lead" viraria a lista inteira importada. A
 * busca continua achando.
 */
const BASE_IMPORTADA_PARADA: Prisma.ClienteWhereInput = {
  NOT: {
    importacaoId: { not: null },
    statusFunil: StatusFunil.NOVO_LEAD,
    conversas: { none: {} },
  },
};

function conversaAberta(porUnidade: PorUnidade) {
  return porUnidade
    ? {
        conversas: {
          ...CONVERSA_ABERTA.conversas,
          where: { ...CONVERSA_ABERTA.conversas.where, AND: [porUnidade] },
        },
      }
    : CONVERSA_ABERTA;
}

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
  /** Orcamento (Lote 2): dia de retomar, `AAAA-MM-DD`. So em ORCAMENTO. */
  retomarEm: string | null;
  /** So em PERDIDO (Lote 2). */
  motivoPerda: MotivoPerda | null;
}

/** O que acompanha a mudanca de coluna (Lote 2). */
export interface DetalhesDaMudanca {
  /** `AAAA-MM-DD`; so vale indo para (ou ja estando em) ORCAMENTO. */
  retomarEm?: string | null;
  /** Obrigatorio indo para PERDIDO. */
  motivoPerda?: MotivoPerda;
}

export const ROTULOS_DA_PERDA: Record<MotivoPerda, string> = {
  [MotivoPerda.PRECO]: 'preço',
  [MotivoPerda.PAGAMENTO]: 'forma de pagamento',
  [MotivoPerda.OUTRA_CLINICA]: 'escolheu outra empresa',
  [MotivoPerda.PAROU_DE_RESPONDER]: 'parou de responder',
  [MotivoPerda.DESISTIU]: 'desistiu',
  [MotivoPerda.OUTRO]: 'outro motivo',
};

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
    private readonly unidades: UnidadesService,
  ) {}

  async quadro(
    autor: UsuarioAutenticado,
    filtros: { busca?: string } = {},
  ): Promise<ColunaDoFunil[]> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const busca = filtros.busca?.trim();

    // Com `nome` cifrado (ETP15), buscar por nome deixou de caber no SQL — os
    // dois caminhos abaixo existem por causa disso. Ver `cripto/busca.ts`.
    const porUnidade = await this.unidades.filtroDeConversas(autor);

    return busca
      ? this.quadroDaBusca(prisma, busca, porUnidade)
      : this.quadroCompleto(prisma, porUnidade);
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
    porUnidade: PorUnidade,
  ): Promise<ColunaDoFunil[]> {
    const [totais, ...colunas] = await Promise.all([
      prisma.cliente.groupBy({
        by: ['statusFunil'],
        where: { AND: [clientesVisiveis(porUnidade), BASE_IMPORTADA_PARADA] },
        _count: { _all: true },
      }),
      ...COLUNAS.map((status) =>
        prisma.cliente.findMany({
          where: {
            statusFunil: status,
            AND: [clientesVisiveis(porUnidade), BASE_IMPORTADA_PARADA],
          },
          orderBy: { atualizadoEm: 'desc' },
          take: CARTOES_POR_COLUNA,
          include: conversaAberta(porUnidade),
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
    porUnidade: PorUnidade,
  ): Promise<ColunaDoFunil[]> {
    const clientes = await prisma.cliente.findMany({
      ...(porUnidade ? { where: clientesVisiveis(porUnidade) } : {}),
      orderBy: { atualizadoEm: 'desc' },
      take: JANELA_DE_BUSCA,
      include: conversaAberta(porUnidade),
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
    detalhes: DetalhesDaMudanca = {},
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

    // Paciente so de outra unidade: o mesmo 404 (Lote 5).
    const porUnidade = await this.unidades.filtroDeConversas(autor);

    if (
      porUnidade &&
      (await prisma.cliente.count({
        where: { id: clienteId, ...clientesVisiveis(porUnidade) },
      })) === 0
    ) {
      throw new NotFoundException('Cliente nao encontrado');
    }

    // Orcamento: mudar so a data de retomar, sem trocar de coluna, tambem vale.
    const novaData =
      status === StatusFunil.ORCAMENTO && detalhes.retomarEm !== undefined;

    if (cliente.statusFunil === status && !novaData) {
      return this.paraCartao(cliente, cliente.conversas[0]);
    }

    // Lote 2: sem motivo, a perda nao entra na conta do resumo e ninguem
    // aprende nada com ela.
    if (status === StatusFunil.PERDIDO && !detalhes.motivoPerda) {
      throw new BadRequestException('Informe o motivo da perda');
    }

    const retomarEm = dataDoCalendario(detalhes.retomarEm);
    const anterior = cliente.statusFunil;

    const atualizado = await prisma.cliente.update({
      where: { id: clienteId },
      data: {
        statusFunil: status,
        ...(status === StatusFunil.ORCAMENTO
          ? { retomarEm, retomarLembradoEm: null }
          : {}),
        ...(status === StatusFunil.PERDIDO
          ? { motivoPerda: detalhes.motivoPerda, perdidoEm: new Date() }
          : {}),
      },
    });

    const conversa = cliente.conversas[0];

    if (conversa) {
      await prisma.mensagem.create({
        data: {
          clinicaId: autor.clinicaId,
          conversaId: conversa.id,
          remetente: RemetenteMensagem.SISTEMA,
          tipo: TipoMensagem.TEXTO,
          texto: `Funil: ${rotulo(anterior)} → ${rotulo(status)}${complemento(
            status,
            retomarEm,
            detalhes.motivoPerda,
          )} (por ${autor.email}).`,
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
      statusFunil: StatusFunil;
      retomarEm: Date | null;
      motivoPerda: MotivoPerda | null;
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
      // Valores de uma passagem anterior pela coluna nao aparecem fora dela.
      retomarEm:
        cliente.statusFunil === StatusFunil.ORCAMENTO && cliente.retomarEm
          ? cliente.retomarEm.toISOString().slice(0, 10)
          : null,
      motivoPerda:
        cliente.statusFunil === StatusFunil.PERDIDO ? cliente.motivoPerda : null,
    };
  }
}

/**
 * `AAAA-MM-DD` vira a data guardada em coluna `date` (meia-noite UTC, como o
 * Prisma le e grava esse tipo). Nulo ou vazio limpa a data.
 */
function dataDoCalendario(valor: string | null | undefined): Date | null {
  if (!valor) return null;

  const data = new Date(`${valor}T00:00:00.000Z`);

  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(valor) ||
    Number.isNaN(data.getTime()) ||
    data.toISOString().slice(0, 10) !== valor
  ) {
    throw new BadRequestException('Data para retomar invalida');
  }

  return data;
}

/** O que vai na nota de historico depois da seta (Lote 2). */
function complemento(
  status: StatusFunil,
  retomarEm: Date | null,
  motivo: MotivoPerda | undefined,
): string {
  if (status === StatusFunil.ORCAMENTO && retomarEm) {
    const [ano, mes, dia] = retomarEm.toISOString().slice(0, 10).split('-');
    return `, retomar em ${dia}/${mes}/${ano}`;
  }

  if (status === StatusFunil.PERDIDO && motivo) {
    return `: ${ROTULOS_DA_PERDA[motivo]}`;
  }

  return '';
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
