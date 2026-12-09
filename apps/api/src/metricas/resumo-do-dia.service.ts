import { BadRequestException, Injectable } from '@nestjs/common';
import {
  MotivoPerda,
  RemetenteMensagem,
  StatusConversa,
  StatusFunil,
} from '@prisma/client';
import { DiaDoCalendario, diaLocal, somarDias } from '../atendimento/feriados';
import { FUSO_PADRAO, inicioDoDiaLocal } from '../atendimento/horario';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { Metricas, MetricasService } from './metricas.service';

export interface LinhaDaEquipe {
  usuarioId: string;
  nome: string;
  /** Mensagens que a pessoa mandou para pacientes no dia. */
  respostas: number;
  /** Em quantas conversas diferentes. */
  conversas: number;
}

export interface LinhaDePerda {
  /** Null so em perda registrada antes do Lote 2, quando o motivo nao existia. */
  motivo: MotivoPerda | null;
  total: number;
}

export interface ResumoDoDia {
  /** `AAAA-MM-DD`, no calendario da clinica. */
  dia: string;
  periodo: { de: Date; ate: Date };
  /** O dia ainda nao acabou: os numeros sao parciais. */
  parcial: boolean;
  leadsNovos: number;
  atendimento: Metricas['atendimento'];
  /** Consultas marcadas para o dia, com o desfecho de cada uma. */
  agenda: Metricas['agenda'];
  equipe: LinhaDaEquipe[];
  perdas: { total: number; porMotivo: LinhaDePerda[] };
  orcamentos: {
    /** Em Orcamento agora. */
    abertos: number;
    /** Desses, com o dia de retomar ate o dia do resumo. */
    paraRetomar: number;
  };
  /**
   * Retrato de agora, e nao do dia: quem esta esperando resposta neste momento
   * e desde quando. E o que a supervisao precisa resolver primeiro.
   */
  esperandoAgora: { conversas: number; desde: Date | null };
}

/** Quem pode estar devendo resposta: na fila ou com alguem. */
const ESPERANDO_GENTE: StatusConversa[] = [
  StatusConversa.AGUARDANDO,
  StatusConversa.EM_ATENDIMENTO,
];

/**
 * Resumo diario para a supervisao (Lote 2, item 15 do comparativo com o guia).
 *
 * Fica dentro do painel, e nao num e-mail ou WhatsApp: o painel ja tem login,
 * papel e escopo por clinica, e mandar numero de desempenho da equipe para fora
 * dele seria um vazamento esperando acontecer.
 *
 * O "dia" e o do calendario da clinica, e as definicoes de atendimento e agenda
 * sao as do dashboard (`MetricasService.doPeriodo`): o resumo nao pode dizer
 * um numero e o dashboard outro para o mesmo dia.
 */
@Injectable()
export class ResumoDoDiaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly metricas: MetricasService,
  ) {}

  async doDia(
    autor: UsuarioAutenticado,
    dia?: string,
    agora: Date = new Date(),
  ): Promise<ResumoDoDia> {
    const clinica = await this.prisma.clinica.findUnique({
      where: { id: autor.clinicaId },
      select: { fusoHorario: true },
    });
    const fuso = clinica?.fusoHorario ?? FUSO_PADRAO;
    const hoje = diaLocal(agora, fuso);
    const alvo =
      dia === 'hoje' ? hoje : dia ? lerDia(dia) : somarDias(hoje, -1);

    const de = inicioDoDiaLocal(alvo, fuso);
    const fimDoDia = new Date(
      inicioDoDiaLocal(somarDias(alvo, 1), fuso).getTime() - 1,
    );

    if (de > agora) {
      throw new BadRequestException('O dia ainda nao comecou');
    }

    const parcial = fimDoDia > agora;
    const periodo = { de, ate: parcial ? agora : fimDoDia };
    const textoDoAlvo = textoDoDia(alvo);
    const prisma = this.prisma.paraClinica(autor.clinicaId);

    const [indicadores, respostas, perdas, abertos, paraRetomar, esperando] =
      await Promise.all([
        this.metricas.doPeriodo(autor.clinicaId, periodo, agora),
        prisma.mensagem.groupBy({
          by: ['usuarioId', 'conversaId'],
          where: {
            remetente: RemetenteMensagem.ATENDENTE,
            usuarioId: { not: null },
            enviadaEm: { gte: periodo.de, lte: periodo.ate },
          },
          _count: { _all: true },
        }),
        prisma.cliente.groupBy({
          by: ['motivoPerda'],
          where: {
            statusFunil: StatusFunil.PERDIDO,
            perdidoEm: { gte: periodo.de, lte: periodo.ate },
          },
          _count: { _all: true },
        }),
        prisma.cliente.count({
          where: { statusFunil: StatusFunil.ORCAMENTO },
        }),
        prisma.cliente.count({
          where: {
            statusFunil: StatusFunil.ORCAMENTO,
            retomarEm: { lte: new Date(`${textoDoAlvo}T00:00:00.000Z`) },
          },
        }),
        prisma.conversa.aggregate({
          where: {
            status: { in: ESPERANDO_GENTE },
            esperaDesde: { not: null },
          },
          _count: { _all: true },
          _min: { esperaDesde: true },
        }),
      ]);

    return {
      dia: textoDoAlvo,
      periodo,
      parcial,
      leadsNovos: indicadores.leads.recebidos,
      atendimento: indicadores.atendimento,
      agenda: indicadores.agenda,
      equipe: await this.equipe(autor.clinicaId, respostas),
      perdas: {
        total: perdas.reduce((soma, linha) => soma + linha._count._all, 0),
        porMotivo: perdas
          .map((linha) => ({
            motivo: linha.motivoPerda,
            total: linha._count._all,
          }))
          .sort((a, b) => b.total - a.total),
      },
      orcamentos: { abertos, paraRetomar },
      esperandoAgora: {
        conversas: esperando._count._all,
        desde: esperando._min.esperaDesde,
      },
    };
  }

  /** Respostas e conversas por pessoa, de quem mais respondeu para quem menos. */
  private async equipe(
    clinicaId: string,
    linhas: {
      usuarioId: string | null;
      conversaId: string;
      _count: { _all: number };
    }[],
  ): Promise<LinhaDaEquipe[]> {
    const porPessoa = new Map<string, LinhaDaEquipe>();

    for (const linha of linhas) {
      if (!linha.usuarioId) continue;

      const atual = porPessoa.get(linha.usuarioId) ?? {
        usuarioId: linha.usuarioId,
        nome: 'Usuário removido',
        respostas: 0,
        conversas: 0,
      };

      atual.respostas += linha._count._all;
      atual.conversas += 1;
      porPessoa.set(linha.usuarioId, atual);
    }

    if (porPessoa.size === 0) return [];

    const usuarios = await this.prisma.paraClinica(clinicaId).usuario.findMany({
      where: { id: { in: [...porPessoa.keys()] } },
      select: { id: true, nome: true },
    });

    for (const usuario of usuarios) {
      const linha = porPessoa.get(usuario.id);

      if (linha) linha.nome = usuario.nome;
    }

    return [...porPessoa.values()].sort(
      (a, b) => b.respostas - a.respostas || a.nome.localeCompare(b.nome),
    );
  }
}

/** `AAAA-MM-DD` que existe no calendario, ou 400. */
function lerDia(texto: string): DiaDoCalendario {
  const [ano, mes, dia] = texto.split('-').map(Number);
  const data = new Date(Date.UTC(ano, mes - 1, dia));

  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(texto) ||
    data.getUTCFullYear() !== ano ||
    data.getUTCMonth() !== mes - 1 ||
    data.getUTCDate() !== dia
  ) {
    throw new BadRequestException('Dia invalido');
  }

  return { ano, mes, dia };
}

function textoDoDia(dia: DiaDoCalendario): string {
  const dois = (numero: number): string => String(numero).padStart(2, '0');

  return `${dia.ano}-${dois(dia.mes)}-${dois(dia.dia)}`;
}
