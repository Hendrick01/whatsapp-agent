import { Injectable, Logger } from '@nestjs/common';
import {
  RemetenteMensagem,
  StatusEntrega,
  TipoMensagem,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import {
  BotaoResposta,
  ItemLista,
  MetaApiClient,
  ResultadoEnvio,
  TipoDeMidia,
} from './meta-api.client';

/** Janela de resposta livre da Meta (ETP2). */
export const JANELA_HORAS = 24;

/**
 * Tentativa de mandar texto livre para quem nao falou nas ultimas 24h. A Meta
 * recusaria com erro 131047; barrar antes evita gastar chamada e deixa claro no
 * log que o caminho certo e um template aprovado (ETP2/ETP14).
 */
export class ForaDaJanelaDe24hError extends Error {
  constructor(readonly conversaId: string) {
    super(
      `Conversa ${conversaId} esta fora da janela de ${JANELA_HORAS}h: use um template aprovado`,
    );
    this.name = 'ForaDaJanelaDe24hError';
  }
}

/**
 * Empresa lado a lado com a plataforma anterior (Lote 10): a outra ainda
 * responde no mesmo numero, entao bot, IA, automacoes e avisos nao mandam
 * nada. So a equipe envia. A entrada e as varreduras ja nao chegam aqui; esta
 * e a rede para o que estava na fila quando o lado a lado foi ligado.
 */
export class LadoALadoError extends Error {
  constructor(readonly conversaId: string) {
    super(
      `Conversa ${conversaId} e de empresa lado a lado com outra plataforma: so a equipe envia`,
    );
    this.name = 'LadoALadoError';
  }
}

interface Destino {
  conversaId: string;
  telefone: string;
  dentroDaJanela: boolean;
}

/** Arquivo do atendente, ja gravado na pasta de midia (Lote 2). */
export interface MidiaParaEnvio {
  conteudo: Buffer;
  mime: string;
  nome: string;
  tipo: TipoMensagem;
  tipoNaMeta: TipoDeMidia;
  /** Caminho relativo na pasta de midia: e por ele que o painel mostra. */
  caminho: string;
}

/** Como a mensagem fica no historico. */
interface Conteudo {
  tipo: TipoMensagem;
  texto: string | null;
  arquivo?: { caminho: string; mime: string; nome: string };
}

interface OpcoesEnvio {
  remetente?: RemetenteMensagem;
  /** Atendente que enviou, quando o remetente e ATENDENTE (metricas da ETP12). */
  usuarioId?: string;
}

/**
 * Envio de mensagens pela Cloud API, com registro no historico da conversa.
 *
 * A mensagem e gravada **antes** do envio e atualizada depois: se a Meta recusar,
 * fica no historico como FALHOU com o motivo, em vez de desaparecer. O paciente
 * nunca recebe algo que o painel nao mostre.
 */
@Injectable()
export class EnvioService {
  private readonly logger = new Logger(EnvioService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly meta: MetaApiClient,
    private readonly realtime: RealtimeGateway,
  ) {}

  async enviarTexto(
    clinicaId: string,
    conversaId: string,
    texto: string,
    opcoes: OpcoesEnvio = {},
  ): Promise<ResultadoEnvio> {
    const destino = await this.destino(
      clinicaId,
      conversaId,
      false,
      opcoes.remetente,
    );

    return this.registrarEEnviar(
      clinicaId,
      destino,
      { tipo: TipoMensagem.TEXTO, texto },
      opcoes,
      () => this.meta.enviarTexto(clinicaId, destino.telefone, texto),
    );
  }

  /**
   * Arquivo do atendente para o paciente (Lote 2, item 12 do comparativo):
   * sobe para a Meta e manda pelo id. Subir faz parte do envio: se a Meta
   * recusar o arquivo, a mensagem fica FALHOU com o motivo, como o texto.
   */
  async enviarMidia(
    clinicaId: string,
    conversaId: string,
    midia: MidiaParaEnvio,
    legenda: string | undefined,
    opcoes: OpcoesEnvio = {},
  ): Promise<ResultadoEnvio> {
    const destino = await this.destino(
      clinicaId,
      conversaId,
      false,
      opcoes.remetente,
    );

    return this.registrarEEnviar(
      clinicaId,
      destino,
      {
        tipo: midia.tipo,
        texto: legenda ?? null,
        arquivo: { caminho: midia.caminho, mime: midia.mime, nome: midia.nome },
      },
      opcoes,
      async () => {
        const { mediaId } = await this.meta.subirMidia(
          clinicaId,
          midia.conteudo,
          midia.mime,
          midia.nome,
        );

        return this.meta.enviarMidia(
          clinicaId,
          destino.telefone,
          midia.tipoNaMeta,
          mediaId,
          { legenda, nomeDoArquivo: midia.nome },
        );
      },
    );
  }

  async enviarBotoes(
    clinicaId: string,
    conversaId: string,
    texto: string,
    botoes: BotaoResposta[],
    opcoes: OpcoesEnvio = {},
  ): Promise<ResultadoEnvio> {
    const destino = await this.destino(
      clinicaId,
      conversaId,
      false,
      opcoes.remetente,
    );

    return this.registrarEEnviar(
      clinicaId,
      destino,
      { tipo: TipoMensagem.INTERATIVO, texto },
      opcoes,
      () => this.meta.enviarBotoes(clinicaId, destino.telefone, texto, botoes),
    );
  }

  async enviarLista(
    clinicaId: string,
    conversaId: string,
    texto: string,
    rotuloBotao: string,
    itens: ItemLista[],
    opcoes: OpcoesEnvio = {},
  ): Promise<ResultadoEnvio> {
    const destino = await this.destino(
      clinicaId,
      conversaId,
      false,
      opcoes.remetente,
    );

    return this.registrarEEnviar(
      clinicaId,
      destino,
      { tipo: TipoMensagem.INTERATIVO, texto },
      opcoes,
      () =>
        this.meta.enviarLista(
          clinicaId,
          destino.telefone,
          texto,
          rotuloBotao,
          itens,
        ),
    );
  }

  /** Template aprovado: o unico envio permitido fora da janela de 24h. */
  async enviarTemplate(
    clinicaId: string,
    conversaId: string,
    template: { nome: string; idioma?: string; parametros?: string[] },
    opcoes: OpcoesEnvio = {},
  ): Promise<ResultadoEnvio> {
    const destino = await this.destino(
      clinicaId,
      conversaId,
      true,
      opcoes.remetente,
    );
    const parametros = template.parametros ?? [];
    const idioma = template.idioma ?? 'pt_BR';

    return this.registrarEEnviar(
      clinicaId,
      destino,
      {
        tipo: TipoMensagem.TEMPLATE,
        texto: `[template ${template.nome}] ${parametros.join(' | ')}`.trim(),
      },
      opcoes,
      () =>
        this.meta.enviarTemplate(
          clinicaId,
          destino.telefone,
          template.nome,
          idioma,
          parametros,
        ),
    );
  }

  private async destino(
    clinicaId: string,
    conversaId: string,
    ehTemplate: boolean,
    remetente: RemetenteMensagem = RemetenteMensagem.BOT,
  ): Promise<Destino> {
    const prisma = this.prisma.paraClinica(clinicaId);
    const conversa = await prisma.conversa.findUnique({
      where: { id: conversaId },
      select: {
        id: true,
        ultimaMensagemClienteEm: true,
        cliente: { select: { telefone: true } },
        clinica: { select: { ladoALadoDesde: true } },
      },
    });

    if (!conversa) {
      throw new Error(`Conversa ${conversaId} nao encontrada`);
    }

    // Antes de gravar: o que nao vai sair nao aparece como falha no painel.
    if (
      conversa.clinica.ladoALadoDesde &&
      remetente !== RemetenteMensagem.ATENDENTE
    ) {
      throw new LadoALadoError(conversaId);
    }

    const limite = Date.now() - JANELA_HORAS * 60 * 60 * 1000;
    const dentroDaJanela =
      conversa.ultimaMensagemClienteEm !== null &&
      conversa.ultimaMensagemClienteEm.getTime() > limite;

    if (!ehTemplate && !dentroDaJanela) {
      throw new ForaDaJanelaDe24hError(conversaId);
    }

    return {
      conversaId: conversa.id,
      telefone: conversa.cliente.telefone,
      dentroDaJanela,
    };
  }

  private async registrarEEnviar(
    clinicaId: string,
    destino: Destino,
    conteudo: Conteudo,
    opcoes: OpcoesEnvio,
    enviar: () => Promise<ResultadoEnvio>,
  ): Promise<ResultadoEnvio> {
    const prisma = this.prisma.paraClinica(clinicaId);
    const remetente = opcoes.remetente ?? RemetenteMensagem.BOT;

    const mensagem = await prisma.mensagem.create({
      data: {
        clinicaId,
        conversaId: destino.conversaId,
        remetente,
        usuarioId: opcoes.usuarioId,
        tipo: conteudo.tipo,
        texto: conteudo.texto,
        ...(conteudo.arquivo
          ? {
              arquivoUrl: conteudo.arquivo.caminho,
              arquivoMime: conteudo.arquivo.mime,
              arquivoNome: conteudo.arquivo.nome,
            }
          : {}),
        statusEntrega: StatusEntrega.PENDENTE,
      },
      select: { id: true },
    });

    try {
      const resultado = await enviar();

      await prisma.mensagem.update({
        where: { id: mensagem.id },
        data: {
          waMessageId: resultado.waMessageId,
          statusEntrega: StatusEntrega.ENVIADA,
        },
      });

      const agora = new Date();

      await prisma.conversa.update({
        where: { id: destino.conversaId },
        data: {
          // Nao mexe em `ultimaMensagemClienteEm`: so o paciente reabre a janela.
          ultimaMensagemEm: agora,
          // Resposta do atendente reinicia o prazo de 15 min da ETP8. Mensagem do
          // bot nao conta: o bot nao esta "atendendo" ninguem.
          // E tambem encerra a espera do paciente e os avisos dela (Lote 2):
          // se ele escrever de novo, comeca outro ciclo.
          ...(remetente === RemetenteMensagem.ATENDENTE
            ? {
                ultimaRespostaAtendenteEm: agora,
                esperaDesde: null,
                alertaSemRespostaEm: null,
                alertaSupervisaoEm: null,
              }
            : {}),
        },
      });

      this.realtime.broadcastParaClinica(clinicaId, 'atendimento:mensagem-enviada', {
        conversaId: destino.conversaId,
        mensagemId: mensagem.id,
        remetente,
        tipo: conteudo.tipo,
        texto: conteudo.texto,
        simulado: resultado.simulado,
      });

      return resultado;
    } catch (erro) {
      const motivo = erro instanceof Error ? erro.message : String(erro);

      this.logger.error(
        `Envio na conversa ${destino.conversaId} falhou: ${motivo}`,
      );

      await prisma.mensagem
        .update({
          where: { id: mensagem.id },
          data: {
            statusEntrega: StatusEntrega.FALHOU,
            erro: motivo.slice(0, 500),
          },
        })
        .catch(() => undefined);

      throw erro;
    }
  }
}
