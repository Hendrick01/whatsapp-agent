import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MetaConfig } from '../config/configuration';

/**
 * Cliente de envio da Meta Cloud API (ETP2).
 *
 * A Fase 4 cuidou do recebimento; enviar entra aqui, junto com a triagem que
 * precisa responder ao paciente.
 *
 * Em desenvolvimento sem `META_ACCESS_TOKEN` o envio e **simulado**: o payload
 * vai para o log e a resposta traz um id local. Isso permite exercitar a triagem
 * inteira sem numero real (a ETP2 descartou a Evolution API mesmo para teste).
 * O modo simulado nunca acontece em producao, porque o boot exige as variaveis
 * META_* quando `NODE_ENV=production`.
 */

export const VERSAO_GRAPH = 'v21.0';

export interface BotaoResposta {
  /** Id devolvido no webhook quando o paciente escolhe (`respostaId`). */
  id: string;
  titulo: string;
}

export interface ItemLista {
  id: string;
  titulo: string;
  descricao?: string;
}

export interface ResultadoEnvio {
  waMessageId: string;
  /** Envio simulado (sem token configurado, so em desenvolvimento). */
  simulado: boolean;
}

export class ErroDaMetaApi extends Error {
  constructor(
    mensagem: string,
    readonly status: number,
    readonly codigo?: number,
  ) {
    super(mensagem);
    this.name = 'ErroDaMetaApi';
  }
}

/** Injetavel para trocar o `fetch` nos testes. */
export const FETCH_META = Symbol('FETCH_META');

@Injectable()
export class MetaApiClient {
  private readonly logger = new Logger(MetaApiClient.name);

  constructor(
    private readonly config: ConfigService,
    @Inject(FETCH_META) private readonly buscar: typeof fetch,
  ) {}

  enviarTexto(telefone: string, texto: string): Promise<ResultadoEnvio> {
    return this.enviar({
      to: telefone,
      type: 'text',
      // A Cloud API mostra preview de link por padrao; num atendimento clinico
      // isso costuma poluir mais do que ajudar.
      text: { body: texto, preview_url: false },
    });
  }

  /** Ate 3 botoes — limite da propria Cloud API. */
  enviarBotoes(
    telefone: string,
    texto: string,
    botoes: BotaoResposta[],
  ): Promise<ResultadoEnvio> {
    return this.enviar({
      to: telefone,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: texto },
        action: {
          buttons: botoes.slice(0, 3).map((botao) => ({
            type: 'reply',
            reply: { id: botao.id, title: botao.titulo.slice(0, 20) },
          })),
        },
      },
    });
  }

  /** Lista com ate 10 itens — limite da Cloud API para uma secao. */
  enviarLista(
    telefone: string,
    texto: string,
    rotuloBotao: string,
    itens: ItemLista[],
  ): Promise<ResultadoEnvio> {
    return this.enviar({
      to: telefone,
      type: 'interactive',
      interactive: {
        type: 'list',
        body: { text: texto },
        action: {
          button: rotuloBotao.slice(0, 20),
          sections: [
            {
              title: 'Opções',
              rows: itens.slice(0, 10).map((item) => ({
                id: item.id,
                title: item.titulo.slice(0, 24),
                ...(item.descricao
                  ? { description: item.descricao.slice(0, 72) }
                  : {}),
              })),
            },
          ],
        },
      },
    });
  }

  /**
   * Template aprovado — o unico jeito de falar com quem esta fora da janela de
   * 24h (ETP2). Usado pelas automacoes da ETP14.
   */
  enviarTemplate(
    telefone: string,
    nomeTemplate: string,
    idioma: string,
    parametros: string[],
  ): Promise<ResultadoEnvio> {
    return this.enviar({
      to: telefone,
      type: 'template',
      template: {
        name: nomeTemplate,
        language: { code: idioma },
        ...(parametros.length > 0
          ? {
              components: [
                {
                  type: 'body',
                  parameters: parametros.map((texto) => ({
                    type: 'text',
                    text: texto,
                  })),
                },
              ],
            }
          : {}),
      },
    });
  }

  private async enviar(
    corpo: Record<string, unknown>,
  ): Promise<ResultadoEnvio> {
    const { accessToken, phoneNumberId } =
      this.config.getOrThrow<MetaConfig>('meta');

    const payload = { messaging_product: 'whatsapp', ...corpo };

    if (!accessToken || !phoneNumberId) {
      this.logger.warn(
        `Envio simulado (sem META_ACCESS_TOKEN): ${JSON.stringify(payload)}`,
      );

      return {
        waMessageId: `wamid.SIMULADO-${Date.now()}-${Math.random()
          .toString(36)
          .slice(2, 8)}`,
        simulado: true,
      };
    }

    const resposta = await this.buscar(
      `https://graph.facebook.com/${VERSAO_GRAPH}/${phoneNumberId}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      },
    );

    const texto = await resposta.text();
    const json = texto ? (JSON.parse(texto) as Record<string, unknown>) : {};

    if (!resposta.ok) {
      const erro = (json.error ?? {}) as { message?: string; code?: number };

      throw new ErroDaMetaApi(
        erro.message ?? `HTTP ${resposta.status}`,
        resposta.status,
        erro.code,
      );
    }

    const mensagens = json.messages as { id?: string }[] | undefined;
    const waMessageId = mensagens?.[0]?.id;

    if (!waMessageId) {
      throw new ErroDaMetaApi('Resposta da Meta sem id de mensagem', 502);
    }

    return { waMessageId, simulado: false };
  }
}
