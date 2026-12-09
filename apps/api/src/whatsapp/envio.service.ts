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

interface Destino {
  conversaId: string;
  telefone: string;
  dentroDaJanela: boolean;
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
    const destino = await this.destino(clinicaId, conversaId, false);

    return this.registrarEEnviar(
      clinicaId,
      destino,
      { tipo: TipoMensagem.TEXTO, texto },
      opcoes,
      () => this.meta.enviarTexto(destino.telefone, texto),
    );
  }

  async enviarBotoes(
    clinicaId: string,
    conversaId: string,
    texto: string,
    botoes: BotaoResposta[],
    opcoes: OpcoesEnvio = {},
  ): Promise<ResultadoEnvio> {
    const destino = await this.destino(clinicaId, conversaId, false);

    return this.registrarEEnviar(
      clinicaId,
      destino,
      { tipo: TipoMensagem.INTERATIVO, texto },
      opcoes,
      () => this.meta.enviarBotoes(destino.telefone, texto, botoes),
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
    const destino = await this.destino(clinicaId, conversaId, false);

    return this.registrarEEnviar(
      clinicaId,
      destino,
      { tipo: TipoMensagem.INTERATIVO, texto },
      opcoes,
      () => this.meta.enviarLista(destino.telefone, texto, rotuloBotao, itens),
    );
  }

  /** Template aprovado: o unico envio permitido fora da janela de 24h. */
  async enviarTemplate(
    clinicaId: string,
    conversaId: string,
    template: { nome: string; idioma?: string; parametros?: string[] },
    opcoes: OpcoesEnvio = {},
  ): Promise<ResultadoEnvio> {
    const destino = await this.destino(clinicaId, conversaId, true);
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
  ): Promise<Destino> {
    const prisma = this.prisma.paraClinica(clinicaId);
    const conversa = await prisma.conversa.findUnique({
      where: { id: conversaId },
      select: {
        id: true,
        ultimaMensagemClienteEm: true,
        cliente: { select: { telefone: true } },
      },
    });

    if (!conversa) {
      throw new Error(`Conversa ${conversaId} nao encontrada`);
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
    conteudo: { tipo: TipoMensagem; texto: string },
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
