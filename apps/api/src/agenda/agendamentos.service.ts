import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  RemetenteMensagem,
  StatusAgendamento,
  StatusConversa,
  StatusEntrega,
  StatusFunil,
  TipoMensagem,
} from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { PrismaEscopado } from '../prisma/tenant';
import { RealtimeGateway } from '../realtime/realtime.gateway';

export const DURACAO_PADRAO_MINUTOS = 30;

/**
 * Como cada desfecho da consulta mexe no funil (ETP1 -> ETP7).
 *
 * O fluxo da ETP1 termina em "paciente compareceu?": sim vira Concluido, nao
 * vira Faltou — e e dai que a automacao de reengajamento da ETP14 parte.
 * CONFIRMADO nao mexe no funil: confirmar presenca nao muda a etapa, so a
 * confianca de que a consulta acontece.
 */
const FUNIL_POR_STATUS: Partial<Record<StatusAgendamento, StatusFunil>> = {
  [StatusAgendamento.AGENDADO]: StatusFunil.AGENDADO,
  [StatusAgendamento.ATENDIDO]: StatusFunil.CONCLUIDO,
  [StatusAgendamento.FALTOU]: StatusFunil.FALTOU,
  // Cancelou: volta a ser um atendimento em aberto, nao um lead perdido — quem
  // decide que o lead se perdeu e a clinica, no kanban.
  [StatusAgendamento.CANCELADO]: StatusFunil.EM_ATENDIMENTO,
};

export interface AgendamentoDoPainel {
  id: string;
  clienteId: string;
  cliente: { nome: string | null; telefone: string };
  dentista: { id: string; nome: string; especialidade: string | null } | null;
  conversaId: string | null;
  inicioEm: Date;
  duracaoMinutos: number;
  status: StatusAgendamento;
  procedimento: string | null;
  observacao: string | null;
  /** Valor cobrado, base da receita por campanha da ETP12. */
  valor: number | null;
}

export interface DadosDeAgendamento {
  clienteId: string;
  inicioEm: Date;
  dentistaId?: string;
  conversaId?: string;
  duracaoMinutos?: number;
  procedimento?: string;
  observacao?: string;
  valor?: number;
}

/**
 * Agendamento e acompanhamento de comparecimento (ETP1).
 *
 * Fecha o fluxo central do plano: marcar a consulta, registrar se o paciente
 * compareceu e reagendar quando ele falta. Cada desfecho reposiciona o cliente
 * no kanban da ETP7, para o quadro nao contar uma historia diferente da agenda.
 */
@Injectable()
export class AgendamentosService {
  private readonly logger = new Logger(AgendamentosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async listar(
    autor: UsuarioAutenticado,
    filtros: {
      de?: Date;
      ate?: Date;
      dentistaId?: string;
      clienteId?: string;
      status?: StatusAgendamento;
    } = {},
  ): Promise<AgendamentoDoPainel[]> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);

    const agendamentos = await prisma.agendamento.findMany({
      where: {
        ...(filtros.de || filtros.ate
          ? {
              inicioEm: {
                ...(filtros.de ? { gte: filtros.de } : {}),
                ...(filtros.ate ? { lte: filtros.ate } : {}),
              },
            }
          : {}),
        ...(filtros.dentistaId ? { dentistaId: filtros.dentistaId } : {}),
        ...(filtros.clienteId ? { clienteId: filtros.clienteId } : {}),
        ...(filtros.status ? { status: filtros.status } : {}),
      },
      orderBy: { inicioEm: 'asc' },
      take: 200,
      include: { cliente: true, dentista: true },
    });

    return agendamentos.map((agendamento) => this.paraPainel(agendamento));
  }

  async criar(
    autor: UsuarioAutenticado,
    dados: DadosDeAgendamento,
  ): Promise<AgendamentoDoPainel> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const duracaoMinutos = dados.duracaoMinutos ?? DURACAO_PADRAO_MINUTOS;

    const cliente = await prisma.cliente.findUnique({
      where: { id: dados.clienteId },
      select: { id: true, nome: true, telefone: true },
    });

    if (!cliente) {
      throw new NotFoundException('Cliente nao encontrado');
    }

    await this.garantirDentista(prisma, dados.dentistaId);
    await this.garantirHorarioLivre(
      prisma,
      dados.dentistaId,
      dados.inicioEm,
      duracaoMinutos,
    );

    const agendamento = await prisma.agendamento.create({
      data: {
        clinicaId: autor.clinicaId,
        clienteId: dados.clienteId,
        dentistaId: dados.dentistaId,
        conversaId: dados.conversaId,
        inicioEm: dados.inicioEm,
        duracaoMinutos,
        procedimento: dados.procedimento,
        observacao: dados.observacao,
        valor: dados.valor,
        criadoPorId: autor.id,
      },
      include: { cliente: true, dentista: true },
    });

    await this.moverFunil(prisma, dados.clienteId, StatusFunil.AGENDADO);
    await this.registrarNota(
      prisma,
      autor.clinicaId,
      dados.clienteId,
      `Horario marcado para ${formatar(dados.inicioEm)}${
        agendamento.dentista ? ` com ${agendamento.dentista.nome}` : ''
      } (por ${autor.email}).`,
    );

    this.avisar(autor.clinicaId, 'agenda:atualizada', {
      agendamentoId: agendamento.id,
      clienteId: dados.clienteId,
      acao: 'criado',
    });

    this.logger.log(
      `Agendamento ${agendamento.id} criado para ${formatar(dados.inicioEm)}`,
    );

    return this.paraPainel(agendamento);
  }

  /**
   * Reagendamento (ETP1): mesma consulta, novo horario. Um agendamento que tinha
   * falhado volta para AGENDADO — e o "paciente reagendou? sim" do fluxo.
   */
  async reagendar(
    autor: UsuarioAutenticado,
    id: string,
    dados: {
      inicioEm?: Date;
      duracaoMinutos?: number;
      dentistaId?: string | null;
      procedimento?: string;
      observacao?: string;
      valor?: number | null;
    },
  ): Promise<AgendamentoDoPainel> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const atual = await this.buscar(prisma, id);

    if (atual.status === StatusAgendamento.ATENDIDO) {
      throw new ConflictException(
        'Horario ja atendido nao pode ser remarcado; marque um novo',
      );
    }

    const inicioEm = dados.inicioEm ?? atual.inicioEm;
    const duracaoMinutos = dados.duracaoMinutos ?? atual.duracaoMinutos;
    const dentistaId =
      dados.dentistaId === undefined ? atual.dentistaId : dados.dentistaId;

    if (dados.dentistaId) {
      await this.garantirDentista(prisma, dados.dentistaId);
    }

    if (
      inicioEm.getTime() !== atual.inicioEm.getTime() ||
      dentistaId !== atual.dentistaId ||
      duracaoMinutos !== atual.duracaoMinutos
    ) {
      await this.garantirHorarioLivre(
        prisma,
        dentistaId ?? undefined,
        inicioEm,
        duracaoMinutos,
        id,
      );
    }

    const remarcou = inicioEm.getTime() !== atual.inicioEm.getTime();

    const agendamento = await prisma.agendamento.update({
      where: { id },
      data: {
        inicioEm,
        duracaoMinutos,
        dentistaId,
        ...(dados.procedimento !== undefined
          ? { procedimento: dados.procedimento }
          : {}),
        ...(dados.observacao !== undefined
          ? { observacao: dados.observacao }
          : {}),
        ...(dados.valor !== undefined ? { valor: dados.valor } : {}),
        // Voltar a ter horario marcado significa voltar para AGENDADO; o
        // follow-up de falta da ETP14 nao deve continuar perseguindo quem ja
        // remarcou.
        ...(remarcou
          ? {
              status: StatusAgendamento.AGENDADO,
              lembreteEnviadoEm: null,
              followupFaltaEm: null,
            }
          : {}),
      },
      include: { cliente: true, dentista: true },
    });

    if (remarcou) {
      await this.moverFunil(prisma, atual.clienteId, StatusFunil.AGENDADO);
      await this.registrarNota(
        prisma,
        autor.clinicaId,
        atual.clienteId,
        `Horario remarcado de ${formatar(atual.inicioEm)} para ${formatar(
          inicioEm,
        )} (por ${autor.email}).`,
      );
    }

    this.avisar(autor.clinicaId, 'agenda:atualizada', {
      agendamentoId: id,
      clienteId: atual.clienteId,
      acao: 'reagendado',
    });

    return this.paraPainel(agendamento);
  }

  /**
   * Registro de comparecimento (ETP1). E a resposta a pergunta "paciente
   * compareceu?", e por isso mexe no kanban.
   */
  async registrarStatus(
    autor: UsuarioAutenticado,
    id: string,
    status: StatusAgendamento,
  ): Promise<AgendamentoDoPainel> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const atual = await this.buscar(prisma, id);

    if (atual.status === status) {
      const agendamento = await prisma.agendamento.findUniqueOrThrow({
        where: { id },
        include: { cliente: true, dentista: true },
      });

      return this.paraPainel(agendamento);
    }

    const agendamento = await prisma.agendamento.update({
      where: { id },
      data: { status },
      include: { cliente: true, dentista: true },
    });

    const funil = FUNIL_POR_STATUS[status];

    if (funil) {
      await this.moverFunil(prisma, atual.clienteId, funil);
    }

    await this.registrarNota(
      prisma,
      autor.clinicaId,
      atual.clienteId,
      `Horario de ${formatar(atual.inicioEm)}: ${rotuloDoStatus(status)} (por ${autor.email}).`,
    );

    this.avisar(autor.clinicaId, 'agenda:atualizada', {
      agendamentoId: id,
      clienteId: atual.clienteId,
      acao: status,
    });

    this.logger.log(`Agendamento ${id} marcado como ${status}`);

    return this.paraPainel(agendamento);
  }

  /** Dois pacientes no mesmo dentista e no mesmo horario e erro de operacao. */
  private async garantirHorarioLivre(
    prisma: PrismaEscopado,
    dentistaId: string | undefined,
    inicioEm: Date,
    duracaoMinutos: number,
    ignorarId?: string,
  ): Promise<void> {
    if (!dentistaId) {
      // Sem dentista escolhido nao ha agenda para conflitar.
      return;
    }

    const fimEm = new Date(inicioEm.getTime() + duracaoMinutos * 60000);

    const doDia = await prisma.agendamento.findMany({
      where: {
        dentistaId,
        status: {
          in: [StatusAgendamento.AGENDADO, StatusAgendamento.CONFIRMADO],
        },
        inicioEm: {
          gte: new Date(inicioEm.getTime() - 12 * 60 * 60000),
          lte: new Date(inicioEm.getTime() + 12 * 60 * 60000),
        },
        ...(ignorarId ? { id: { not: ignorarId } } : {}),
      },
      select: { id: true, inicioEm: true, duracaoMinutos: true },
    });

    const conflito = doDia.find((outro) => {
      const outroFim = new Date(
        outro.inicioEm.getTime() + outro.duracaoMinutos * 60000,
      );

      return outro.inicioEm < fimEm && inicioEm < outroFim;
    });

    if (conflito) {
      throw new ConflictException(
        `O profissional ja tem horario marcado as ${formatar(conflito.inicioEm)}`,
      );
    }
  }

  private async garantirDentista(
    prisma: PrismaEscopado,
    dentistaId: string | undefined,
  ): Promise<void> {
    if (!dentistaId) {
      return;
    }

    const dentista = await prisma.dentista.findFirst({
      where: { id: dentistaId, ativo: true },
      select: { id: true },
    });

    if (!dentista) {
      throw new BadRequestException('Profissional nao encontrado ou inativo');
    }
  }

  private async moverFunil(
    prisma: PrismaEscopado,
    clienteId: string,
    statusFunil: StatusFunil,
  ): Promise<void> {
    await prisma.cliente.update({
      where: { id: clienteId },
      data: { statusFunil },
    });
  }

  /**
   * A nota vai para a conversa aberta do paciente, quando existe: e no historico
   * do atendimento que alguem procura o que foi combinado.
   */
  private async registrarNota(
    prisma: PrismaEscopado,
    clinicaId: string,
    clienteId: string,
    texto: string,
  ): Promise<void> {
    const conversa = await prisma.conversa.findFirst({
      where: { clienteId, status: { not: StatusConversa.ENCERRADA } },
      orderBy: { ultimaMensagemEm: 'desc' },
      select: { id: true },
    });

    if (!conversa) {
      return;
    }

    await prisma.mensagem.create({
      data: {
        clinicaId,
        conversaId: conversa.id,
        remetente: RemetenteMensagem.SISTEMA,
        tipo: TipoMensagem.TEXTO,
        texto,
        statusEntrega: StatusEntrega.INTERNA,
      },
    });
  }

  private async buscar(prisma: PrismaEscopado, id: string) {
    const agendamento = await prisma.agendamento.findUnique({
      where: { id },
    });

    if (!agendamento) {
      throw new NotFoundException('Agendamento nao encontrado');
    }

    return agendamento;
  }

  private paraPainel(agendamento: {
    id: string;
    clienteId: string;
    conversaId: string | null;
    inicioEm: Date;
    duracaoMinutos: number;
    status: StatusAgendamento;
    procedimento: string | null;
    observacao: string | null;
    valor: Prisma.Decimal | null;
    cliente: { nome: string | null; telefone: string };
    dentista: { id: string; nome: string; especialidade: string | null } | null;
  }): AgendamentoDoPainel {
    return {
      id: agendamento.id,
      clienteId: agendamento.clienteId,
      cliente: {
        nome: agendamento.cliente.nome,
        telefone: agendamento.cliente.telefone,
      },
      dentista: agendamento.dentista
        ? {
            id: agendamento.dentista.id,
            nome: agendamento.dentista.nome,
            especialidade: agendamento.dentista.especialidade,
          }
        : null,
      conversaId: agendamento.conversaId,
      inicioEm: agendamento.inicioEm,
      duracaoMinutos: agendamento.duracaoMinutos,
      status: agendamento.status,
      procedimento: agendamento.procedimento,
      observacao: agendamento.observacao,
      // Decimal do Prisma vira number aqui: o painel consome JSON, e um Decimal
      // serializado sozinho sairia como objeto.
      valor: agendamento.valor === null ? null : Number(agendamento.valor),
    };
  }

  private avisar(clinicaId: string, evento: string, dados: unknown): void {
    this.realtime.broadcastParaClinica(clinicaId, evento, dados);
  }
}

export function rotuloDoStatus(status: StatusAgendamento): string {
  const rotulos: Record<StatusAgendamento, string> = {
    [StatusAgendamento.AGENDADO]: 'agendada',
    [StatusAgendamento.CONFIRMADO]: 'confirmada pelo cliente',
    [StatusAgendamento.ATENDIDO]: 'cliente compareceu',
    [StatusAgendamento.FALTOU]: 'cliente faltou',
    [StatusAgendamento.CANCELADO]: 'cancelada',
  };

  return rotulos[status];
}

/** Data legivel para as notas de historico, no fuso de Sao Paulo. */
function formatar(data: Date): string {
  return data.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
