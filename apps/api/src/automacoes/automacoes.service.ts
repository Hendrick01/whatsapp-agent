import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  RemetenteMensagem,
  StatusAgendamento,
  StatusAprovacaoMeta,
  StatusConversa,
  StatusEntrega,
  StatusFunil,
  TipoMensagem,
} from '@prisma/client';
import {
  diaLocal,
  FeriadosDaClinica,
  feriadosDaClinica,
} from '../atendimento/feriados';
import {
  estaEmHorarioDeAtendimento,
  FUSO_PADRAO,
  HorarioAtendimento,
  horarioDaClinica,
  minutosUteisEntre,
} from '../atendimento/horario';
import { PrismaService } from '../prisma/prisma.service';
import { PrismaEscopado } from '../prisma/tenant';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { RecursosService } from '../recursos/recursos.service';
import { EnvioService } from '../whatsapp/envio.service';
import {
  HORAS_APOS_FALTA,
  HORAS_ANTES_DO_LEMBRETE,
  HORAS_ATE_PESQUISA,
  MINUTOS_ATE_SUPERVISAO,
  MINUTOS_SEM_RESPOSTA,
  NomeDaRegra,
  parametros,
  primeiroNome,
  minutosEmMs,
  REGRAS,
} from './regras';

export type ResultadoDaVarredura = Record<NomeDaRegra, number> & {
  /** Envios que a regra queria fazer e nao pode (template nao aprovado, etc). */
  ignorados: number;
};

/** Quem pode estar devendo resposta ao paciente: na fila ou com alguem. */
const ESPERANDO_GENTE: StatusConversa[] = [
  StatusConversa.AGUARDANDO,
  StatusConversa.EM_ATENDIMENTO,
];

/** O que a varredura precisa saber do relogio de cada clinica. */
interface CalendarioDaClinica {
  horario: HorarioAtendimento;
  fuso: string;
  feriados: FeriadosDaClinica;
}

const ZERADO = (): ResultadoDaVarredura => ({
  AVISO_SEM_RESPOSTA: 0,
  AVISO_SUPERVISAO: 0,
  RETOMAR_ORCAMENTO: 0,
  LEMBRETE_DE_CONSULTA: 0,
  FOLLOWUP_DE_FALTA: 0,
  PESQUISA_DE_SATISFACAO: 0,
  ignorados: 0,
});

/**
 * Motor de automacoes (ETP14).
 *
 * Varre o que esta pendente e dispara as regras de `regras.ts`. Roda para todas
 * as clinicas, como a varredura da fila: e manutencao, nao requisicao de usuario.
 *
 * Duas travas valem para tudo aqui:
 *   - **Fora da janela de 24h so template aprovado passa** (ETP2). Toda regra que
 *     fala com o paciente usa template; se ele ainda nao foi aprovado pela Meta,
 *     a regra e pulada e registrada, em vez de tentar um envio que seria recusado.
 *   - **A leitura e feita pelo cliente de manutencao** (`paraManutencao()`), e
 *     nao pelo cru: a varredura precisa olhar todas as clinicas, mas o nome do
 *     paciente e cifrado (ETP15) e vai como parametro de template pago. Lido
 *     sem a extension, o paciente receberia `enc:v1:...` no lugar do nome.
 *   - **Cada disparo deixa marca no banco** (`lembrete_enviado_em`,
 *     `followup_falta_em`, `pesquisa_enviada_em`, `alerta_sem_resposta_em`,
 *     `retomar_lembrado_em`). E o
 *     que impede a varredura seguinte de mandar a mesma mensagem de novo.
 */
@Injectable()
export class AutomacoesService {
  private readonly logger = new Logger(AutomacoesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly envio: EnvioService,
    private readonly realtime: RealtimeGateway,
    private readonly config: ConfigService,
    private readonly recursos: RecursosService,
  ) {}

  /**
   * Clinicas fora desta varredura pela chave por clinica (Lote 2). Vazio vira
   * filtro nenhum, para nao mexer na consulta de quem nao desligou nada.
   */
  private foraDaVarredura: string[] = [];

  private semAsDesligadas(): { clinicaId?: { notIn: string[] } } {
    return this.foraDaVarredura.length > 0
      ? { clinicaId: { notIn: this.foraDaVarredura } }
      : {};
  }

  /** Interruptor de operacao: permite pausar os envios sem deploy. */
  get ativas(): boolean {
    return this.config.get<string>('AUTOMACOES_ATIVAS') !== 'false';
  }

  async executar(agora: Date = new Date()): Promise<ResultadoDaVarredura> {
    if (!this.ativas) {
      this.logger.warn('Automacoes desligadas por AUTOMACOES_ATIVAS=false');
      return ZERADO();
    }

    const resultado = ZERADO();

    // Lido a cada varredura: desligar numa clinica vale ja na proxima.
    this.foraDaVarredura = await this.recursos.clinicasSem('automacoes');

    await this.avisarConversasSemResposta(agora, resultado);
    await this.lembrarOrcamentos(agora, resultado);
    await this.lembrarConsultas(agora, resultado);
    await this.chamarQuemFaltou(agora, resultado);
    await this.pedirAvaliacao(agora, resultado);

    const total = REGRAS.reduce((soma, regra) => soma + resultado[regra.nome], 0);

    if (total > 0 || resultado.ignorados > 0) {
      this.logger.log(
        `Automacoes: ${total} disparo(s), ${resultado.ignorados} ignorado(s)`,
      );
    }

    return resultado;
  }

  /**
   * "Paciente ficou 10 minutos sem resposta -> avisar supervisor" (ETP14), em
   * dois degraus desde o Lote 2 (item 9 do comparativo com o guia):
   *
   * 1. `MINUTOS_SEM_RESPOSTA` de expediente: avisa a equipe, que pode agir;
   * 2. `MINUTOS_ATE_SUPERVISAO`: se ainda ninguem respondeu, a supervisao.
   *
   * O relogio parte de `esperaDesde`, o inicio da espera atual, e nao da
   * ultima mensagem do paciente: quem manda "alo?" a cada minuto nao empurra o
   * aviso para frente. Resposta de atendente encerra o ciclo e zera os
   * degraus; o paciente que volta a escrever abre outro, e e avisado de novo.
   * Conta so minutos de expediente: noite e feriado nao viram alarme.
   *
   * Sao avisos internos: nao gastam template nem dependem da janela de 24h.
   */
  private async avisarConversasSemResposta(
    agora: Date,
    resultado: ResultadoDaVarredura,
  ): Promise<void> {
    // Minuto de expediente nunca e mais curto que o de relogio: o filtro pelo
    // relogio so tira do caminho quem com certeza ainda nao venceu.
    const limite = new Date(agora.getTime() - minutosEmMs(MINUTOS_SEM_RESPOSTA));

    const esperando = await this.prisma.paraManutencao().conversa.findMany({
      where: {
        ...this.semAsDesligadas(),
        status: { in: ESPERANDO_GENTE },
        esperaDesde: { not: null, lt: limite },
        alertaSupervisaoEm: null,
      },
      select: {
        id: true,
        clinicaId: true,
        esperaDesde: true,
        alertaSemRespostaEm: true,
        cliente: { select: { nome: true, telefone: true } },
      },
      orderBy: { esperaDesde: 'asc' },
      take: 200,
    });

    const relogios = new Map<string, (desde: Date) => number>();

    for (const conversa of esperando) {
      if (!conversa.esperaDesde) continue;

      let relogio = relogios.get(conversa.clinicaId);

      if (!relogio) {
        relogio = await this.relogioDeExpediente(conversa.clinicaId, agora);
        relogios.set(conversa.clinicaId, relogio);
      }

      const esperaMin = Math.round(relogio(conversa.esperaDesde));
      const degrau =
        conversa.alertaSemRespostaEm === null
          ? esperaMin >= MINUTOS_SEM_RESPOSTA
            ? 'AVISO_SEM_RESPOSTA'
            : null
          : esperaMin >= MINUTOS_ATE_SUPERVISAO
            ? 'AVISO_SUPERVISAO'
            : null;

      if (!degrau) continue;

      const prisma = this.prisma.paraClinica(conversa.clinicaId);
      const primeiro = degrau === 'AVISO_SEM_RESPOSTA';

      // Confere e marca de uma vez: se o atendente respondeu (ou o paciente
      // abriu outro ciclo) entre a leitura e aqui, a conversa nao casa mais e
      // ninguem e avisado a toa.
      const marcadas = await prisma.conversa.updateMany({
        where: {
          id: conversa.id,
          status: { in: ESPERANDO_GENTE },
          esperaDesde: conversa.esperaDesde,
          ...(primeiro
            ? { alertaSemRespostaEm: null }
            : { alertaSupervisaoEm: null }),
        },
        data: primeiro
          ? { alertaSemRespostaEm: agora }
          : { alertaSupervisaoEm: agora },
      });

      if (marcadas.count === 0) continue;

      await this.registrarNota(
        prisma,
        conversa.clinicaId,
        conversa.id,
        `Automacao: paciente esperando ha ${esperaMin} minutos de expediente sem resposta. ${
          primeiro ? 'Equipe avisada.' : 'Supervisao avisada.'
        }`,
      );

      this.realtime.broadcastParaClinica(
        conversa.clinicaId,
        'automacao:alerta',
        {
          regra: degrau,
          conversaId: conversa.id,
          paciente: conversa.cliente.nome ?? conversa.cliente.telefone,
          esperaMin,
        },
      );

      resultado[degrau] += 1;
    }
  }

  /** Minutos de expediente da clinica entre um instante e `agora`. */
  private async relogioDeExpediente(
    clinicaId: string,
    agora: Date,
  ): Promise<(desde: Date) => number> {
    const { horario, fuso, feriados } =
      await this.calendarioDaClinica(clinicaId);

    return (desde) => minutosUteisEntre(desde, agora, horario, fuso, feriados);
  }

  private async calendarioDaClinica(
    clinicaId: string,
  ): Promise<CalendarioDaClinica> {
    const clinica = await this.prisma.clinica.findUnique({
      where: { id: clinicaId },
      select: { horarioAtendimento: true, fusoHorario: true, feriados: true },
    });

    return {
      horario: horarioDaClinica(clinica?.horarioAtendimento),
      fuso: clinica?.fusoHorario ?? FUSO_PADRAO,
      feriados: feriadosDaClinica(clinica?.feriados),
    };
  }

  /**
   * Orcamento com dia para retomar (Lote 2, item 14 do comparativo com o
   * guia): no dia combinado, com a clinica aberta, a equipe e avisada e a
   * conversa ganha a nota. Interno como o aviso de fila: retomar orcamento e
   * conversa de gente, e quem escolhe o que dizer (e, fora da janela de 24h,
   * com qual template) e o atendente.
   *
   * Data que ja passou tambem lembra, na primeira varredura com a clinica
   * aberta. Trocar a data no quadro zera a marca e arma o lembrete de novo.
   */
  private async lembrarOrcamentos(
    agora: Date,
    resultado: ResultadoDaVarredura,
  ): Promise<void> {
    // Nenhum fuso esta um dia inteiro a frente do UTC: o filtro largo so tira
    // do caminho quem com certeza ainda nao venceu; o dia exato e conferido no
    // calendario de cada clinica.
    const amanha = new Date(
      Date.UTC(
        agora.getUTCFullYear(),
        agora.getUTCMonth(),
        agora.getUTCDate() + 1,
      ),
    );

    const vencidos = await this.prisma.paraManutencao().cliente.findMany({
      where: {
        ...this.semAsDesligadas(),
        statusFunil: StatusFunil.ORCAMENTO,
        retomarEm: { not: null, lte: amanha },
        retomarLembradoEm: null,
      },
      select: {
        id: true,
        clinicaId: true,
        nome: true,
        telefone: true,
        retomarEm: true,
        // A conversa mais recente, aberta ou nao: e onde o historico do
        // orcamento esta.
        conversas: {
          orderBy: { ultimaMensagemEm: 'desc' },
          take: 1,
          select: { id: true },
        },
      },
      orderBy: { retomarEm: 'asc' },
      take: 200,
    });

    const hojeNaClinica = new Map<string, { hoje: string; aberta: boolean }>();

    for (const cliente of vencidos) {
      if (!cliente.retomarEm) continue;

      let clinica = hojeNaClinica.get(cliente.clinicaId);

      if (!clinica) {
        const { horario, fuso, feriados } = await this.calendarioDaClinica(
          cliente.clinicaId,
        );

        clinica = {
          hoje: textoDoDia(diaLocal(agora, fuso)),
          aberta: estaEmHorarioDeAtendimento(agora, horario, fuso, feriados),
        };
        hojeNaClinica.set(cliente.clinicaId, clinica);
      }

      const dia = cliente.retomarEm.toISOString().slice(0, 10);

      // Lembrete com a clinica fechada cairia para ninguem ver: espera abrir.
      if (!clinica.aberta || dia > clinica.hoje) continue;

      const prisma = this.prisma.paraClinica(cliente.clinicaId);

      // Confere e marca de uma vez: se alguem mudou a coluna ou a data entre a
      // leitura e aqui, o lembrete antigo nao sai.
      const marcados = await prisma.cliente.updateMany({
        where: {
          id: cliente.id,
          statusFunil: StatusFunil.ORCAMENTO,
          retomarEm: cliente.retomarEm,
          retomarLembradoEm: null,
        },
        data: { retomarLembradoEm: agora },
      });

      if (marcados.count === 0) continue;

      const conversaId = cliente.conversas[0]?.id;
      const [ano, mes, diaDoMes] = dia.split('-');

      if (conversaId) {
        await this.registrarNota(
          prisma,
          cliente.clinicaId,
          conversaId,
          `Automacao: dia de retomar o orcamento (combinado para ${diaDoMes}/${mes}/${ano}).`,
        );
      }

      this.realtime.broadcastParaClinica(
        cliente.clinicaId,
        'automacao:alerta',
        {
          regra: 'RETOMAR_ORCAMENTO',
          conversaId,
          clienteId: cliente.id,
          paciente: cliente.nome ?? cliente.telefone,
          retomarEm: dia,
        },
      );

      resultado.RETOMAR_ORCAMENTO += 1;
    }
  }

  /** "Paciente agendou -> criar lembrete" (ETP14). */
  private async lembrarConsultas(
    agora: Date,
    resultado: ResultadoDaVarredura,
  ): Promise<void> {
    const limite = new Date(
      agora.getTime() + HORAS_ANTES_DO_LEMBRETE * 60 * 60 * 1000,
    );

    const consultas = await this.prisma.paraManutencao().agendamento.findMany({
      where: {
        ...this.semAsDesligadas(),
        status: {
          in: [StatusAgendamento.AGENDADO, StatusAgendamento.CONFIRMADO],
        },
        lembreteEnviadoEm: null,
        inicioEm: { gt: agora, lte: limite },
      },
      include: { cliente: true, clinica: { select: { nome: true } } },
      take: 200,
    });

    for (const consulta of consultas) {
      const enviado = await this.enviarTemplate(
        consulta.clinicaId,
        consulta.clienteId,
        'lembrete_consulta',
        parametros.lembrete(
          primeiroNome(consulta.cliente.nome, consulta.cliente.telefone),
          formatar(consulta.inicioEm),
          consulta.clinica.nome,
        ),
        resultado,
      );

      if (!enviado) {
        continue;
      }

      await this.prisma
        .paraClinica(consulta.clinicaId)
        .agendamento.update({
          where: { id: consulta.id },
          data: { lembreteEnviadoEm: agora },
        });

      resultado.LEMBRETE_DE_CONSULTA += 1;
    }
  }

  /** "Paciente faltou -> enviar mensagem automatica" (ETP14/ETP1). */
  private async chamarQuemFaltou(
    agora: Date,
    resultado: ResultadoDaVarredura,
  ): Promise<void> {
    const limite = new Date(agora.getTime() - HORAS_APOS_FALTA * 60 * 60 * 1000);

    const faltas = await this.prisma.paraManutencao().agendamento.findMany({
      where: {
        ...this.semAsDesligadas(),
        status: StatusAgendamento.FALTOU,
        followupFaltaEm: null,
        inicioEm: { lt: limite },
      },
      include: { cliente: true },
      take: 200,
    });

    for (const consulta of faltas) {
      const enviado = await this.enviarTemplate(
        consulta.clinicaId,
        consulta.clienteId,
        'retorno_falta',
        parametros.falta(
          primeiroNome(consulta.cliente.nome, consulta.cliente.telefone),
          formatar(consulta.inicioEm),
        ),
        resultado,
      );

      if (!enviado) {
        continue;
      }

      await this.prisma
        .paraClinica(consulta.clinicaId)
        .agendamento.update({
          where: { id: consulta.id },
          data: { followupFaltaEm: agora },
        });

      resultado.FOLLOWUP_DE_FALTA += 1;
    }
  }

  /** "Paciente concluiu tratamento -> enviar pesquisa de satisfacao" (ETP14). */
  private async pedirAvaliacao(
    agora: Date,
    resultado: ResultadoDaVarredura,
  ): Promise<void> {
    const limite = new Date(agora.getTime() - HORAS_ATE_PESQUISA * 60 * 60 * 1000);

    const atendidas = await this.prisma.paraManutencao().agendamento.findMany({
      where: {
        ...this.semAsDesligadas(),
        status: StatusAgendamento.ATENDIDO,
        pesquisaEnviadaEm: null,
        inicioEm: { lt: limite },
      },
      include: { cliente: true, clinica: { select: { nome: true } } },
      take: 200,
    });

    for (const consulta of atendidas) {
      const enviado = await this.enviarTemplate(
        consulta.clinicaId,
        consulta.clienteId,
        'pesquisa_satisfacao',
        parametros.pesquisa(
          primeiroNome(consulta.cliente.nome, consulta.cliente.telefone),
          consulta.clinica.nome,
        ),
        resultado,
      );

      if (!enviado) {
        continue;
      }

      await this.prisma
        .paraClinica(consulta.clinicaId)
        .agendamento.update({
          where: { id: consulta.id },
          data: { pesquisaEnviadaEm: agora },
        });

      resultado.PESQUISA_DE_SATISFACAO += 1;
    }
  }

  /**
   * Envio de template com as duas checagens que a ETP2 impoe: o template precisa
   * existir e estar aprovado pela Meta, e precisa haver uma conversa onde
   * registrar a mensagem.
   */
  private async enviarTemplate(
    clinicaId: string,
    clienteId: string,
    nomeDoTemplate: string,
    valores: string[],
    resultado: ResultadoDaVarredura,
  ): Promise<boolean> {
    const prisma = this.prisma.paraClinica(clinicaId);

    const template = await prisma.templateMensagem.findUnique({
      where: { clinicaId_nome: { clinicaId, nome: nomeDoTemplate } },
    });

    if (!template || template.status !== StatusAprovacaoMeta.APROVADO) {
      this.logger.warn(
        `Template ${nomeDoTemplate} nao esta aprovado na Meta: automacao adiada`,
      );
      resultado.ignorados += 1;
      return false;
    }

    // Qualquer conversa serve como registro: template atravessa a janela de 24h,
    // e o historico do paciente e onde a mensagem precisa aparecer.
    const conversa = await prisma.conversa.findFirst({
      where: { clienteId },
      orderBy: { ultimaMensagemEm: 'desc' },
      select: { id: true },
    });

    if (!conversa) {
      this.logger.warn(
        `Cliente ${clienteId} nao tem conversa para registrar o template ${nomeDoTemplate}`,
      );
      resultado.ignorados += 1;
      return false;
    }

    try {
      await this.envio.enviarTemplate(clinicaId, conversa.id, {
        nome: template.metaTemplateName ?? template.nome,
        idioma: template.idioma,
        parametros: valores,
      });

      return true;
    } catch (erro) {
      // Falha de envio nao marca a coluna de controle: a proxima varredura tenta
      // de novo, que e o comportamento certo para instabilidade da Meta.
      this.logger.error(
        `Automacao ${nomeDoTemplate} falhou para o cliente ${clienteId}: ${
          erro instanceof Error ? erro.message : String(erro)
        }`,
      );
      resultado.ignorados += 1;
      return false;
    }
  }

  private async registrarNota(
    prisma: PrismaEscopado,
    clinicaId: string,
    conversaId: string,
    texto: string,
  ): Promise<void> {
    await prisma.mensagem.create({
      data: {
        clinicaId,
        conversaId,
        remetente: RemetenteMensagem.SISTEMA,
        tipo: TipoMensagem.TEXTO,
        texto,
        statusEntrega: StatusEntrega.INTERNA,
      },
    });
  }
}

function textoDoDia(dia: { ano: number; mes: number; dia: number }): string {
  const dois = (numero: number): string => String(numero).padStart(2, '0');

  return `${dia.ano}-${dois(dia.mes)}-${dois(dia.dia)}`;
}

function formatar(data: Date): string {
  return data.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
