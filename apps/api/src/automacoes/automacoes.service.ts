import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  RemetenteMensagem,
  StatusAgendamento,
  StatusAprovacaoMeta,
  StatusConversa,
  StatusEntrega,
  TipoMensagem,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PrismaEscopado } from '../prisma/tenant';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { RecursosService } from '../recursos/recursos.service';
import { EnvioService } from '../whatsapp/envio.service';
import {
  HORAS_APOS_FALTA,
  HORAS_ANTES_DO_LEMBRETE,
  HORAS_ATE_PESQUISA,
  MINUTOS_SEM_RESPOSTA,
  NomeDaRegra,
  parametros,
  primeiroNome,
  minutosEmMs,
} from './regras';

export type ResultadoDaVarredura = Record<NomeDaRegra, number> & {
  /** Envios que a regra queria fazer e nao pode (template nao aprovado, etc). */
  ignorados: number;
};

const ZERADO = (): ResultadoDaVarredura => ({
  AVISO_SEM_RESPOSTA: 0,
  LEMBRETE_DE_CONSULTA: 0,
  FOLLOWUP_DE_FALTA: 0,
  PESQUISA_DE_SATISFACAO: 0,
  ignorados: 0,
});

/**
 * Motor de automacoes (ETP14).
 *
 * Varre o que esta pendente e dispara as quatro regras do plano. Roda para todas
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
 *     `followup_falta_em`, `pesquisa_enviada_em`, `alerta_sem_resposta_em`). E o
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
    await this.lembrarConsultas(agora, resultado);
    await this.chamarQuemFaltou(agora, resultado);
    await this.pedirAvaliacao(agora, resultado);

    const total =
      resultado.AVISO_SEM_RESPOSTA +
      resultado.LEMBRETE_DE_CONSULTA +
      resultado.FOLLOWUP_DE_FALTA +
      resultado.PESQUISA_DE_SATISFACAO;

    if (total > 0 || resultado.ignorados > 0) {
      this.logger.log(
        `Automacoes: ${total} disparo(s), ${resultado.ignorados} ignorado(s)`,
      );
    }

    return resultado;
  }

  /**
   * "Paciente ficou 10 minutos sem resposta -> avisar supervisor" (ETP14).
   *
   * Este e o unico aviso que nao vai para o paciente: e um alerta interno, e por
   * isso nao gasta template nem depende da janela de 24h.
   */
  private async avisarConversasSemResposta(
    agora: Date,
    resultado: ResultadoDaVarredura,
  ): Promise<void> {
    const limite = new Date(agora.getTime() - minutosEmMs(MINUTOS_SEM_RESPOSTA));

    const paradas = await this.prisma.paraManutencao().conversa.findMany({
      where: {
        ...this.semAsDesligadas(),
        status: StatusConversa.AGUARDANDO,
        alertaSemRespostaEm: null,
        ultimaMensagemClienteEm: { not: null, lt: limite },
      },
      select: {
        id: true,
        clinicaId: true,
        ultimaMensagemClienteEm: true,
        cliente: { select: { nome: true, telefone: true } },
      },
      take: 200,
    });

    for (const conversa of paradas) {
      const prisma = this.prisma.paraClinica(conversa.clinicaId);
      const esperaMin = Math.round(
        (agora.getTime() - (conversa.ultimaMensagemClienteEm?.getTime() ?? 0)) /
          60000,
      );

      await prisma.conversa.update({
        where: { id: conversa.id },
        data: { alertaSemRespostaEm: agora },
      });

      await this.registrarNota(
        prisma,
        conversa.clinicaId,
        conversa.id,
        `Automacao: paciente esperando ha ${esperaMin} minutos sem resposta.`,
      );

      this.realtime.broadcastParaClinica(
        conversa.clinicaId,
        'automacao:alerta',
        {
          regra: 'AVISO_SEM_RESPOSTA',
          conversaId: conversa.id,
          paciente: conversa.cliente.nome ?? conversa.cliente.telefone,
          esperaMin,
        },
      );

      resultado.AVISO_SEM_RESPOSTA += 1;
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

function formatar(data: Date): string {
  return data.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
