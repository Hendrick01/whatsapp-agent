import { Injectable, Logger } from '@nestjs/common';
import { EtapaBot, StatusConversa } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RoteiroDoBot, textoDoBot } from '../roteiro/roteiro';
import { RoteiroService } from '../roteiro/roteiro.service';
import {
  idDaLinha,
  kmLegivel,
  maisPerto,
  normalizarCodigo,
  ROTULO_LISTA_DE_UNIDADES,
  unidadeDaLinha,
} from '../unidades/unidade';
import { UnidadePublica, UnidadesService } from '../unidades/unidades.service';
import { EnvioService } from '../whatsapp/envio.service';
import { EventoMensagemRecebida } from '../whatsapp/payload';
import { escolhaPorTexto } from './escolha-digitada';
import { feriadosDaClinica } from './feriados';
import {
  estaEmHorarioDeAtendimento,
  horarioDaClinica,
  proximaAbertura,
} from './horario';
import {
  BOTOES_CONSENTIMENTO,
  ID_CONSENTIMENTO_ACEITO,
  ID_CONSENTIMENTO_RECUSADO,
  IDADE_MAXIMA,
  IDADE_MINIMA,
  Textos,
  VERSAO_DO_CONSENTIMENTO,
} from './triagem.mensagens';

export type AcaoTriagem =
  | 'IGNORADO'
  | 'PEDIU_CONSENTIMENTO'
  | 'CONSENTIMENTO_RECUSADO'
  | 'PERGUNTOU_NOME'
  | 'PERGUNTOU_IDADE'
  | 'PERGUNTOU_SERVICO'
  | 'PERGUNTOU_UNIDADE'
  | 'ESCALOU';

export interface ResultadoTriagem {
  acao: AcaoTriagem;
  etapa: EtapaBot;
  /** Escalou sem completar a triagem (paciente nao usou a lista). */
  semTriagem?: boolean;
  /** Escalou fora do expediente: a equipe responde na abertura (Lote 5). */
  foraDeHorario?: boolean;
}

/**
 * Clinica fechada no momento da mensagem (Lote 5). A triagem corre igual; so
 * a passagem para a fila muda de texto, dizendo quando a equipe responde.
 */
interface Fechamento {
  clinica: string;
  /** Proxima abertura, como "amanha as 08:00"; ausente quando nao da para calcular. */
  retorno?: string;
}

/** Depois disso o bot desiste de insistir e chama um humano. */
export const MAX_TENTATIVAS = 3;

/**
 * Triagem automatica do chatbot (ETP11).
 *
 * Decisoes que vem travadas da etapa:
 *   - **Botoes e listas** para escolher o servico: menos erro de digitacao e
 *     suporte nativo da Cloud API. Desde o Lote 2, o nome do servico digitado
 *     tambem vale quando casa com uma unica opcao (`escolha-digitada.ts`);
 *     frase livre continua recusada. Nome e idade nao tem alternativa
 *     interativa, entao seguem em texto.
 *   - **Fora do horario comercial** a triagem corre igual e a conversa espera a
 *     abertura na fila (Lote 5; ate entao o bot encerrava e pedia para o
 *     paciente escrever de novo no expediente).
 *   - **Clinica com duas ou mais unidades** (Lote 5): depois do servico o bot
 *     pergunta a unidade, por lista, nome digitado ou localizacao. Pula a
 *     pergunta quando a conversa ja tem unidade (link da unidade ou
 *     atendimento anterior).
 *   - **Sempre escala para humano** logo depois da triagem. O bot nao tenta
 *     responder endereco, preco ou convenio na v1.
 *   - Textos, lista de servicos e rotulo da lista vem do roteiro da clinica
 *     (Lote 3), lido a cada mensagem: a edicao no painel vale na seguinte.
 *   - Lead organico passa pela mesma triagem do lead pago (ETP1).
 *
 * A maquina de estados vive em `conversas.etapa_bot`, e nao em memoria: cada
 * mensagem do paciente chega em um job diferente, possivelmente em outro processo.
 */
@Injectable()
export class TriagemService {
  private readonly logger = new Logger(TriagemService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly envio: EnvioService,
    private readonly roteiro: RoteiroService,
    private readonly unidades: UnidadesService,
  ) {}

  async processar(
    clinicaId: string,
    conversaId: string,
    evento: EventoMensagemRecebida,
    agora: Date = new Date(),
  ): Promise<ResultadoTriagem> {
    const prisma = this.prisma.paraClinica(clinicaId);

    const conversa = await prisma.conversa.findUnique({
      where: { id: conversaId },
      select: {
        id: true,
        status: true,
        etapaBot: true,
        tentativasBot: true,
        unidadeId: true,
        cliente: {
          select: {
            id: true,
            nome: true,
            idade: true,
            tratamento: true,
            consentimentoEm: true,
          },
        },
      },
    });

    // Conversa que um atendente ja assumiu (ou que foi encerrada) nao volta para
    // o bot: o humano tem a palavra final.
    if (!conversa || conversa.status !== StatusConversa.BOT) {
      return {
        acao: 'IGNORADO',
        etapa: conversa?.etapaBot ?? EtapaBot.CONCLUIDA,
      };
    }

    // Fora do expediente a triagem corre igual (Lote 5): o lead da noite chega
    // triado na abertura, ainda dentro da janela de 24 horas, sem precisar
    // escrever de novo. So o texto da passagem para a fila muda.
    const { nome: nomeClinica, fechado } = await this.situacaoDoHorario(
      clinicaId,
      agora,
    );
    const roteiro = await this.roteiro.doBot(clinicaId);
    const cliente = conversa.cliente;

    switch (conversa.etapaBot) {
      case EtapaBot.NAO_INICIADA:
        // Saudacao e primeira pergunta num balao so (Lote 2, item 13): o
        // paciente le tudo de uma vez e a conversa abre com uma mensagem a
        // menos.
        return this.perguntarProximo(
          clinicaId,
          conversaId,
          roteiro,
          cliente,
          nomeClinica,
          textoDoBot(roteiro, 'saudacao', { empresa: nomeClinica }),
        );

      case EtapaBot.AGUARDANDO_CONSENTIMENTO:
        return this.receberConsentimento(
          clinicaId,
          conversa,
          evento,
          roteiro,
          nomeClinica,
          fechado,
        );

      case EtapaBot.AGUARDANDO_NOME:
        return this.receberNome(
          clinicaId,
          conversa,
          evento,
          roteiro,
          nomeClinica,
          fechado,
        );

      case EtapaBot.AGUARDANDO_IDADE:
        return this.receberIdade(clinicaId, conversa, evento, roteiro, fechado);

      case EtapaBot.AGUARDANDO_TRATAMENTO:
        return this.receberServico(
          clinicaId,
          conversa,
          evento,
          roteiro,
          fechado,
        );

      case EtapaBot.AGUARDANDO_UNIDADE:
        return this.receberUnidade(
          clinicaId,
          conversa,
          evento,
          roteiro,
          fechado,
        );

      default:
        // Estado inesperado (triagem ja concluida com a conversa ainda no bot):
        // escalar e mais seguro do que reiniciar a conversa do zero.
        return this.escalar(
          clinicaId,
          conversaId,
          roteiro,
          cliente.nome,
          true,
          fechado,
        );
    }
  }

  /**
   * Paciente que ja e da casa entra direto na fila, sem bot (ETP1). Fora do
   * expediente ele recebe o mesmo aviso de quem termina a triagem a noite
   * (Lote 5); no horario, nada muda. Devolve se avisou.
   */
  async avisarSeFechado(
    clinicaId: string,
    conversaId: string,
    agora: Date = new Date(),
  ): Promise<boolean> {
    const { fechado } = await this.situacaoDoHorario(clinicaId, agora);

    if (!fechado) return false;

    const conversa = await this.prisma
      .paraClinica(clinicaId)
      .conversa.findUnique({
        where: { id: conversaId },
        select: { cliente: { select: { nome: true } } },
      });

    await this.envio.enviarTexto(
      clinicaId,
      conversaId,
      this.textoFechado(
        await this.roteiro.doBot(clinicaId),
        fechado,
        conversa?.cliente.nome ?? null,
      ),
    );

    return true;
  }

  /** Nome da clinica e, quando ela esta fechada agora, quando abre de novo. */
  private async situacaoDoHorario(
    clinicaId: string,
    agora: Date,
  ): Promise<{ nome: string; fechado: Fechamento | null }> {
    const clinica = await this.prisma.clinica.findUniqueOrThrow({
      where: { id: clinicaId },
      select: {
        nome: true,
        fusoHorario: true,
        horarioAtendimento: true,
        feriados: true,
      },
    });

    const horario = horarioDaClinica(clinica.horarioAtendimento);
    const feriados = feriadosDaClinica(clinica.feriados);

    if (
      estaEmHorarioDeAtendimento(agora, horario, clinica.fusoHorario, feriados)
    ) {
      return { nome: clinica.nome, fechado: null };
    }

    return {
      nome: clinica.nome,
      fechado: {
        clinica: clinica.nome,
        retorno: proximaAbertura(agora, horario, clinica.fusoHorario, feriados),
      },
    };
  }

  private textoFechado(
    roteiro: RoteiroDoBot,
    fechado: Fechamento,
    nome: string | null,
  ): string {
    return textoDoBot(roteiro, 'handoffForaDeHorario', {
      nome: nome ?? undefined,
      empresa: fechado.clinica,
      retorno: fechado.retorno,
    });
  }

  /**
   * Pergunta o proximo dado que falta. Cada caminho manda exatamente uma
   * mensagem; `abertura`, quando vem, entra no topo dela.
   */
  private async perguntarProximo(
    clinicaId: string,
    conversaId: string,
    roteiro: RoteiroDoBot,
    cliente: {
      nome: string | null;
      idade: number | null;
      consentimentoEm?: Date | null;
    },
    nomeClinica: string,
    abertura?: string,
  ): Promise<ResultadoTriagem> {
    const prisma = this.prisma.paraClinica(clinicaId);

    // O consentimento vem antes de qualquer pergunta: coletar primeiro e pedir
    // autorizacao depois inverteria a ordem que a LGPD exige (ETP15).
    if (!cliente.consentimentoEm) {
      await this.envio.enviarBotoes(
        clinicaId,
        conversaId,
        comAbertura(abertura, Textos.consentimento(nomeClinica)),
        BOTOES_CONSENTIMENTO,
      );

      await prisma.conversa.update({
        where: { id: conversaId },
        data: {
          etapaBot: EtapaBot.AGUARDANDO_CONSENTIMENTO,
          tentativasBot: 0,
        },
      });

      return {
        acao: 'PEDIU_CONSENTIMENTO',
        etapa: EtapaBot.AGUARDANDO_CONSENTIMENTO,
      };
    }

    if (!cliente.nome) {
      await this.envio.enviarTexto(
        clinicaId,
        conversaId,
        comAbertura(abertura, textoDoBot(roteiro, 'perguntaNome')),
      );
      await prisma.conversa.update({
        where: { id: conversaId },
        data: { etapaBot: EtapaBot.AGUARDANDO_NOME, tentativasBot: 0 },
      });

      return { acao: 'PERGUNTOU_NOME', etapa: EtapaBot.AGUARDANDO_NOME };
    }

    // A idade so e perguntada quando o roteiro pede (Lote 7).
    if (roteiro.perguntarIdade && cliente.idade === null) {
      await this.envio.enviarTexto(
        clinicaId,
        conversaId,
        comAbertura(
          abertura,
          textoDoBot(roteiro, 'perguntaIdade', { nome: cliente.nome }),
        ),
      );
      await prisma.conversa.update({
        where: { id: conversaId },
        data: { etapaBot: EtapaBot.AGUARDANDO_IDADE, tentativasBot: 0 },
      });

      return { acao: 'PERGUNTOU_IDADE', etapa: EtapaBot.AGUARDANDO_IDADE };
    }

    return this.perguntarServico(
      clinicaId,
      conversaId,
      roteiro,
      cliente.nome,
      abertura,
    );
  }

  private async perguntarServico(
    clinicaId: string,
    conversaId: string,
    roteiro: RoteiroDoBot,
    nome: string | null,
    abertura?: string,
  ): Promise<ResultadoTriagem> {
    await this.envio.enviarLista(
      clinicaId,
      conversaId,
      comAbertura(
        abertura,
        textoDoBot(roteiro, 'perguntaServico', { nome: nome ?? undefined }),
      ),
      roteiro.rotuloLista,
      roteiro.servicos,
    );

    await this.prisma.paraClinica(clinicaId).conversa.update({
      where: { id: conversaId },
      data: { etapaBot: EtapaBot.AGUARDANDO_TRATAMENTO, tentativasBot: 0 },
    });

    return { acao: 'PERGUNTOU_SERVICO', etapa: EtapaBot.AGUARDANDO_TRATAMENTO };
  }

  /**
   * Aceite ou recusa do consentimento (ETP15).
   *
   * Recusa encerra a conversa e marca o cadastro para anonimizacao antecipada:
   * sem aceite nao ha base legal para guardar o que ja chegou pelo webhook.
   *
   * Tres respostas fora dos botoes escalam para humano **sem** registrar aceite
   * — o atendente explica e registra no painel. Insistir mais viraria um bot que
   * nao deixa a pessoa falar com ninguem, e presumir o aceite seria pior ainda.
   */
  private async receberConsentimento(
    clinicaId: string,
    conversa: ConversaEmTriagem,
    evento: EventoMensagemRecebida,
    roteiro: RoteiroDoBot,
    nomeClinica: string,
    fechado: Fechamento | null,
  ): Promise<ResultadoTriagem> {
    const prisma = this.prisma.paraClinica(clinicaId);

    if (evento.respostaId === ID_CONSENTIMENTO_ACEITO) {
      await prisma.cliente.update({
        where: { id: conversa.cliente.id },
        data: {
          consentimentoEm: new Date(),
          consentimentoVersao: VERSAO_DO_CONSENTIMENTO,
          consentimentoRecusadoEm: null,
        },
      });

      return this.perguntarProximo(
        clinicaId,
        conversa.id,
        roteiro,
        { ...conversa.cliente, consentimentoEm: new Date() },
        nomeClinica,
      );
    }

    if (evento.respostaId === ID_CONSENTIMENTO_RECUSADO) {
      await this.envio.enviarTexto(
        clinicaId,
        conversa.id,
        Textos.consentimentoRecusado(nomeClinica),
      );

      await prisma.cliente.update({
        where: { id: conversa.cliente.id },
        data: {
          consentimentoRecusadoEm: new Date(),
          consentimentoEm: null,
          consentimentoVersao: null,
        },
      });

      await prisma.conversa.update({
        where: { id: conversa.id },
        data: {
          status: StatusConversa.ENCERRADA,
          etapaBot: EtapaBot.CONCLUIDA,
          encerradaEm: new Date(),
        },
      });

      this.logger.log(
        `Conversa ${conversa.id} encerrada: consentimento recusado`,
      );

      return { acao: 'CONSENTIMENTO_RECUSADO', etapa: EtapaBot.CONCLUIDA };
    }

    if (conversa.tentativasBot + 1 >= MAX_TENTATIVAS) {
      return this.escalar(
        clinicaId,
        conversa.id,
        roteiro,
        conversa.cliente.nome,
        true,
        fechado,
      );
    }

    await this.envio.enviarBotoes(
      clinicaId,
      conversa.id,
      Textos.consentimentoInvalido(),
      BOTOES_CONSENTIMENTO,
    );

    await prisma.conversa.update({
      where: { id: conversa.id },
      data: { tentativasBot: { increment: 1 } },
    });

    return {
      acao: 'PEDIU_CONSENTIMENTO',
      etapa: EtapaBot.AGUARDANDO_CONSENTIMENTO,
    };
  }

  private async receberNome(
    clinicaId: string,
    conversa: ConversaEmTriagem,
    evento: EventoMensagemRecebida,
    roteiro: RoteiroDoBot,
    nomeClinica: string,
    fechado: Fechamento | null,
  ): Promise<ResultadoTriagem> {
    const nome = normalizarNome(evento.texto);

    if (!nome) {
      return this.insistir(
        clinicaId,
        conversa,
        roteiro,
        textoDoBot(roteiro, 'nomeInvalido'),
        'PERGUNTOU_NOME',
        fechado,
      );
    }

    const prisma = this.prisma.paraClinica(clinicaId);

    await prisma.cliente.update({
      where: { id: conversa.cliente.id },
      data: { nome },
    });

    return this.perguntarProximo(
      clinicaId,
      conversa.id,
      roteiro,
      { ...conversa.cliente, nome },
      nomeClinica,
    );
  }

  private async receberIdade(
    clinicaId: string,
    conversa: ConversaEmTriagem,
    evento: EventoMensagemRecebida,
    roteiro: RoteiroDoBot,
    fechado: Fechamento | null,
  ): Promise<ResultadoTriagem> {
    const idade = interpretarIdade(evento.texto);

    if (idade === undefined) {
      return this.insistir(
        clinicaId,
        conversa,
        roteiro,
        textoDoBot(roteiro, 'idadeInvalida'),
        'PERGUNTOU_IDADE',
        fechado,
      );
    }

    const prisma = this.prisma.paraClinica(clinicaId);

    await prisma.cliente.update({
      where: { id: conversa.cliente.id },
      data: { idade },
    });

    return this.perguntarServico(
      clinicaId,
      conversa.id,
      roteiro,
      conversa.cliente.nome,
    );
  }

  private async receberServico(
    clinicaId: string,
    conversa: ConversaEmTriagem,
    evento: EventoMensagemRecebida,
    roteiro: RoteiroDoBot,
    fechado: Fechamento | null,
  ): Promise<ResultadoTriagem> {
    // Toque na lista vale pelo id. Texto digitado vale quando casa com uma
    // unica opcao (Lote 2); frase livre e texto ambiguo continuam recusados.
    // Toque numa lista antiga, de um servico que a clinica tirou, cai no
    // "nao entendi" e recebe a lista nova.
    const servico = evento.respostaId
      ? roteiro.servicos.find((item) => item.id === evento.respostaId)
      : escolhaPorTexto(evento.texto, roteiro.servicos);

    if (!servico) {
      if (conversa.tentativasBot + 1 >= MAX_TENTATIVAS) {
        return this.escalar(
          clinicaId,
          conversa.id,
          roteiro,
          conversa.cliente.nome,
          true,
          fechado,
        );
      }

      await this.envio.enviarTexto(
        clinicaId,
        conversa.id,
        textoDoBot(roteiro, 'servicoInvalido'),
      );

      return this.perguntarServicoDeNovo(clinicaId, conversa, roteiro);
    }

    await this.prisma.paraClinica(clinicaId).cliente.update({
      where: { id: conversa.cliente.id },
      data: { tratamento: servico.titulo },
    });

    // Clinica com duas ou mais unidades (Lote 5): falta saber qual, a nao
    // ser que a conversa ja tenha chegado com ela.
    const unidades = conversa.unidadeId
      ? []
      : await this.unidades.ativas(clinicaId);

    if (unidades.length >= 2) {
      return this.perguntarUnidade(
        clinicaId,
        conversa.id,
        roteiro,
        conversa.cliente.nome,
        unidades,
        0,
      );
    }

    if (unidades.length === 1) {
      await this.definirUnidade(clinicaId, conversa.id, unidades[0].id);
    }

    return this.escalar(
      clinicaId,
      conversa.id,
      roteiro,
      conversa.cliente.nome,
      false,
      fechado,
    );
  }

  /** Lista das unidades ativas; `tentativas` conta os "nao entendi". */
  private async perguntarUnidade(
    clinicaId: string,
    conversaId: string,
    roteiro: RoteiroDoBot,
    nome: string | null,
    unidades: UnidadePublica[],
    tentativas: number,
  ): Promise<ResultadoTriagem> {
    await this.envio.enviarLista(
      clinicaId,
      conversaId,
      textoDoBot(roteiro, 'perguntaUnidade', { nome: nome ?? undefined }),
      ROTULO_LISTA_DE_UNIDADES,
      unidades.map((unidade) => ({
        id: idDaLinha(unidade.id),
        titulo: unidade.nome,
        ...(unidade.endereco ? { descricao: unidade.endereco } : {}),
      })),
    );

    await this.prisma.paraClinica(clinicaId).conversa.update({
      where: { id: conversaId },
      data: { etapaBot: EtapaBot.AGUARDANDO_UNIDADE, tentativasBot: tentativas },
    });

    return { acao: 'PERGUNTOU_UNIDADE', etapa: EtapaBot.AGUARDANDO_UNIDADE };
  }

  /**
   * Unidade escolhida (Lote 5): toque na lista, nome ou codigo digitado, ou a
   * localizacao do paciente, que vira a unidade mais perto em linha reta.
   * Sem entender depois de MAX_TENTATIVAS, passa para a equipe sem unidade:
   * o atendente pergunta.
   */
  private async receberUnidade(
    clinicaId: string,
    conversa: ConversaEmTriagem,
    evento: EventoMensagemRecebida,
    roteiro: RoteiroDoBot,
    fechado: Fechamento | null,
  ): Promise<ResultadoTriagem> {
    const unidades = await this.unidades.ativas(clinicaId);
    const nome = conversa.cliente.nome;

    // Desativaram unidades no meio da conversa: com menos de duas, nao ha o
    // que perguntar.
    if (unidades.length < 2) {
      if (unidades.length === 1) {
        await this.definirUnidade(clinicaId, conversa.id, unidades[0].id);
      }

      return this.escalar(clinicaId, conversa.id, roteiro, nome, false, fechado);
    }

    const { unidade, aviso } = escolherUnidade(evento, unidades, roteiro);

    if (!unidade) {
      if (conversa.tentativasBot + 1 >= MAX_TENTATIVAS) {
        return this.escalar(clinicaId, conversa.id, roteiro, nome, true, fechado);
      }

      await this.envio.enviarTexto(
        clinicaId,
        conversa.id,
        textoDoBot(roteiro, 'unidadeInvalida'),
      );

      return this.perguntarUnidade(
        clinicaId,
        conversa.id,
        roteiro,
        nome,
        unidades,
        conversa.tentativasBot + 1,
      );
    }

    await this.definirUnidade(clinicaId, conversa.id, unidade.id);

    return this.escalar(
      clinicaId,
      conversa.id,
      roteiro,
      nome,
      false,
      fechado,
      aviso,
    );
  }

  private async definirUnidade(
    clinicaId: string,
    conversaId: string,
    unidadeId: string,
  ): Promise<void> {
    await this.prisma.paraClinica(clinicaId).conversa.update({
      where: { id: conversaId },
      data: { unidadeId },
    });
  }

  /** Reenvia a lista mantendo a contagem de tentativas. */
  private async perguntarServicoDeNovo(
    clinicaId: string,
    conversa: ConversaEmTriagem,
    roteiro: RoteiroDoBot,
  ): Promise<ResultadoTriagem> {
    await this.envio.enviarLista(
      clinicaId,
      conversa.id,
      textoDoBot(roteiro, 'perguntaServico', {
        nome: conversa.cliente.nome ?? undefined,
      }),
      roteiro.rotuloLista,
      roteiro.servicos,
    );

    await this.prisma.paraClinica(clinicaId).conversa.update({
      where: { id: conversa.id },
      data: {
        etapaBot: EtapaBot.AGUARDANDO_TRATAMENTO,
        tentativasBot: { increment: 1 },
      },
    });

    return { acao: 'PERGUNTOU_SERVICO', etapa: EtapaBot.AGUARDANDO_TRATAMENTO };
  }

  /** Repete a pergunta de texto, desistindo para humano depois de MAX_TENTATIVAS. */
  private async insistir(
    clinicaId: string,
    conversa: ConversaEmTriagem,
    roteiro: RoteiroDoBot,
    texto: string,
    acao: AcaoTriagem,
    fechado: Fechamento | null,
  ): Promise<ResultadoTriagem> {
    if (conversa.tentativasBot + 1 >= MAX_TENTATIVAS) {
      return this.escalar(
        clinicaId,
        conversa.id,
        roteiro,
        conversa.cliente.nome,
        true,
        fechado,
      );
    }

    await this.envio.enviarTexto(clinicaId, conversa.id, texto);
    await this.prisma.paraClinica(clinicaId).conversa.update({
      where: { id: conversa.id },
      data: { tentativasBot: { increment: 1 } },
    });

    return { acao, etapa: conversa.etapaBot };
  }

  /**
   * Handoff para a fila humana (ETP8/ETP9). E o unico final feliz da triagem: a
   * ETP11 travou que o bot nao tenta responder duvidas por conta propria.
   *
   * Fora do expediente (Lote 5) a conversa entra na fila do mesmo jeito; o
   * texto diz quando a equipe responde, e o relogio da espera conta so o
   * expediente, entao ninguem e cobrado pela noite.
   */
  private async escalar(
    clinicaId: string,
    conversaId: string,
    roteiro: RoteiroDoBot,
    nome: string | null,
    semTriagem: boolean,
    fechado: Fechamento | null,
    abertura?: string,
  ): Promise<ResultadoTriagem> {
    const agora = new Date();

    await this.envio.enviarTexto(
      clinicaId,
      conversaId,
      comAbertura(
        abertura,
        fechado
          ? this.textoFechado(roteiro, fechado, nome)
          : semTriagem
            ? textoDoBot(roteiro, 'handoffSemTriagem')
            : textoDoBot(roteiro, 'handoff', { nome: nome ?? undefined }),
      ),
    );

    await this.prisma.paraClinica(clinicaId).conversa.update({
      where: { id: conversaId },
      data: {
        status: StatusConversa.AGUARDANDO,
        etapaBot: EtapaBot.CONCLUIDA,
        tentativasBot: 0,
        // Inicio do relogio da primeira resposta e da espera (Lote 2).
        escaladaEm: agora,
        esperaDesde: agora,
        alertaSemRespostaEm: null,
        alertaSupervisaoEm: null,
      },
    });

    this.logger.log(
      `Conversa ${conversaId} escalada para a fila${
        semTriagem ? ' sem completar a triagem' : ''
      }${fechado ? ', fora do horario' : ''}`,
    );

    return {
      acao: 'ESCALOU',
      etapa: EtapaBot.CONCLUIDA,
      semTriagem,
      ...(fechado ? { foraDeHorario: true } : {}),
    };
  }
}

interface ConversaEmTriagem {
  id: string;
  etapaBot: EtapaBot;
  tentativasBot: number;
  unidadeId: string | null;
  cliente: {
    id: string;
    nome: string | null;
    idade: number | null;
    tratamento: string | null;
    consentimentoEm: Date | null;
  };
}

/** Nome digitado pelo paciente: sem mensagem de midia, sem texto quilometrico. */
export function normalizarNome(texto: string | undefined): string | undefined {
  const limpo = texto?.replace(/\s+/g, ' ').trim();

  if (!limpo || limpo.length < 2 || limpo.length > 80) {
    return undefined;
  }

  // So digitos nao e nome (costuma ser o paciente respondendo outra coisa).
  if (/^\d+$/.test(limpo)) {
    return undefined;
  }

  return limpo;
}

/** Aceita "34", "34 anos", "tenho 34". Recusa o que nao virar idade plausivel. */
export function interpretarIdade(texto: string | undefined): number | undefined {
  const numeros = texto?.match(/\d{1,3}/g);

  if (!numeros || numeros.length !== 1) {
    return undefined;
  }

  const idade = Number(numeros[0]);

  if (idade < IDADE_MINIMA || idade > IDADE_MAXIMA) {
    return undefined;
  }

  return idade;
}

/**
 * Junta a abertura (saudacao) com a pergunta num balao so. O corpo de botoes da
 * Cloud API aceita 1024 caracteres; saudacao e consentimento juntos ficam bem
 * abaixo disso, e o teste de mensagens confere.
 */
function comAbertura(abertura: string | undefined, texto: string): string {
  return abertura ? `${abertura}\n\n${texto}` : texto;
}

/**
 * Qual unidade a resposta aponta (Lote 5). A localizacao tambem devolve o
 * aviso de qual ficou mais perto, que sai no balao da passagem para a fila.
 */
export function escolherUnidade(
  evento: EventoMensagemRecebida,
  unidades: UnidadePublica[],
  roteiro: RoteiroDoBot,
): { unidade?: UnidadePublica; aviso?: string } {
  const daLinha = unidadeDaLinha(evento.respostaId);

  if (daLinha) {
    return { unidade: unidades.find((unidade) => unidade.id === daLinha) };
  }

  const { latitude, longitude } = evento.localizacao ?? {};

  if (latitude !== undefined && longitude !== undefined) {
    const perto = maisPerto(unidades, { latitude, longitude });

    return perto
      ? {
          unidade: perto.unidade,
          aviso: textoDoBot(roteiro, 'unidadePelaLocalizacao', {
            unidade: perto.unidade.nome,
            endereco: perto.unidade.endereco ?? undefined,
            km: kmLegivel(perto.km),
          }),
        }
      : {};
  }

  // O codigo do link ("zona-sul") tambem vale digitado.
  const codigo = normalizarCodigo(evento.texto ?? '');
  const peloCodigo = unidades.find((unidade) => unidade.codigo === codigo);

  return {
    unidade:
      peloCodigo ??
      escolhaPorTexto(
        evento.texto,
        unidades.map((unidade) => ({ ...unidade, titulo: unidade.nome })),
      ),
  };
}
