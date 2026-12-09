import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MetaConfig } from '../config/configuration';
import { CredenciaisMetaService } from './credenciais-meta.service';

/**
 * Cliente de envio da Meta Cloud API (ETP2).
 *
 * A Fase 4 cuidou do recebimento; enviar entra aqui, junto com a triagem que
 * precisa responder ao paciente.
 *
 * Cada chamada leva a empresa: o numero e o token saem do cadastro dela
 * (`CredenciaisMetaService`, Lote 8), nunca de uma configuracao unica.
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

export interface MidiaSubida {
  /** Id da midia na Meta: e por ele que a mensagem aponta o arquivo. */
  mediaId: string;
  simulada: boolean;
}

/** Tipos de midia como a Cloud API chama no campo `type`. */
export type TipoDeMidia = 'image' | 'audio' | 'video' | 'document';

export interface MidiaBaixada {
  conteudo: Buffer;
  mime: string;
  /** Baixada de mentira (sem token configurado, so em desenvolvimento). */
  simulada: boolean;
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

/** Teto padrao de espera pela Graph, quando a configuracao nao diz outro. */
export const TEMPO_LIMITE_PADRAO_MS = 15_000;

/** Injetavel para trocar o `fetch` nos testes. */
export const FETCH_META = Symbol('FETCH_META');

@Injectable()
export class MetaApiClient {
  private readonly logger = new Logger(MetaApiClient.name);

  constructor(
    private readonly config: ConfigService,
    @Inject(FETCH_META) private readonly buscar: typeof fetch,
    private readonly credenciais: CredenciaisMetaService,
  ) {}

  enviarTexto(
    clinicaId: string,
    telefone: string,
    texto: string,
  ): Promise<ResultadoEnvio> {
    return this.enviar(clinicaId, {
      to: telefone,
      type: 'text',
      // A Cloud API mostra preview de link por padrao; num atendimento clinico
      // isso costuma poluir mais do que ajudar.
      text: { body: texto, preview_url: false },
    });
  }

  /** Ate 3 botoes — limite da propria Cloud API. */
  enviarBotoes(
    clinicaId: string,
    telefone: string,
    texto: string,
    botoes: BotaoResposta[],
  ): Promise<ResultadoEnvio> {
    return this.enviar(clinicaId, {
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
    clinicaId: string,
    telefone: string,
    texto: string,
    rotuloBotao: string,
    itens: ItemLista[],
  ): Promise<ResultadoEnvio> {
    return this.enviar(clinicaId, {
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
    clinicaId: string,
    telefone: string,
    nomeTemplate: string,
    idioma: string,
    parametros: string[],
  ): Promise<ResultadoEnvio> {
    return this.enviar(clinicaId, {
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

  /**
   * Sobe o arquivo do atendente para a Meta (Lote 2, item 12 do comparativo).
   *
   * O guia manda um link publico para a Meta baixar; aqui isso contrariaria a
   * regra da Fase 15 de nunca servir midia em publico. Subir para
   * `/{phone_number_id}/media` e mandar pelo id nao deixa link nenhum no
   * caminho: a Meta guarda o arquivo por 30 dias, so para a entrega.
   */
  async subirMidia(
    clinicaId: string,
    conteudo: Buffer,
    mime: string,
    nome: string,
  ): Promise<MidiaSubida> {
    const remetente = await this.remetente(clinicaId);

    if (!remetente) {
      this.logger.warn(
        `Upload simulado de ${nome} (${conteudo.byteLength} bytes, sem META_ACCESS_TOKEN)`,
      );

      return {
        mediaId: `SIMULADO-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        simulada: true,
      };
    }

    const { accessToken, phoneNumberId } = remetente;
    const formulario = new FormData();
    formulario.append('messaging_product', 'whatsapp');
    formulario.append('type', mime);
    formulario.append(
      'file',
      new Blob([new Uint8Array(conteudo)], { type: mime }),
      nome,
    );

    // Sem Content-Type a mao: o fetch monta o multipart com a fronteira.
    const { resposta, conteudo: json } = await this.chamar(
      `https://graph.facebook.com/${VERSAO_GRAPH}/${phoneNumberId}/media`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
        body: formulario,
      },
      lerJson,
      true,
    );

    if (!resposta.ok) {
      throw erroDaResposta(resposta, json);
    }

    const mediaId = typeof json.id === 'string' ? json.id : undefined;

    if (!mediaId) {
      throw new ErroDaMetaApi('Resposta da Meta sem id de midia', 502);
    }

    return { mediaId, simulada: false };
  }

  /**
   * Mensagem que aponta a midia ja subida. Legenda vale para imagem, video e
   * documento (audio nao tem); o nome do arquivo, so para documento.
   */
  enviarMidia(
    clinicaId: string,
    telefone: string,
    tipo: TipoDeMidia,
    mediaId: string,
    opcoes: { legenda?: string; nomeDoArquivo?: string } = {},
  ): Promise<ResultadoEnvio> {
    return this.enviar(clinicaId, {
      to: telefone,
      type: tipo,
      [tipo]: {
        id: mediaId,
        ...(opcoes.legenda && tipo !== 'audio'
          ? { caption: opcoes.legenda }
          : {}),
        ...(opcoes.nomeDoArquivo && tipo === 'document'
          ? { filename: opcoes.nomeDoArquivo }
          : {}),
      },
    });
  }

  /**
   * Baixa a midia que o paciente mandou (Fase 15).
   *
   * Sao duas chamadas, e nao uma: a Graph devolve primeiro **uma URL temporaria**
   * e so depois os bytes. A URL vale poucos minutos, mas o `media_id` vale
   * semanas — por isso cada tentativa refaz as duas etapas, e uma repeticao da
   * fila horas depois ainda funciona.
   *
   * O download da segunda etapa tambem vai com o token: e um endereco do
   * `lookaside.fbsbx.com`, nao um link publico.
   */
  /**
   * O numero como esta registrado na Meta, so digitos (Lote 3, QR da
   * divulgacao). E o formato que vale no link wa.me impresso: com ou sem o
   * nono digito, conforme o registro (armadilha do erro 131030). Sem token,
   * `null`: em desenvolvimento nao ha numero de verdade.
   */
  async numeroRegistrado(clinicaId: string): Promise<string | null> {
    const { accessToken, phoneNumberId } =
      await this.credenciais.daEmpresa(clinicaId);

    if (!accessToken || !phoneNumberId) return null;

    const { resposta, conteudo } = await this.chamar(
      `https://graph.facebook.com/${VERSAO_GRAPH}/${encodeURIComponent(phoneNumberId)}?fields=display_phone_number`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      lerJson,
    );

    if (!resposta.ok) {
      throw new ErroDaMetaApi(
        'Nao foi possivel consultar o numero na Meta',
        resposta.status,
        erroDaResposta(resposta, conteudo).codigo,
      );
    }

    const exibido = conteudo.display_phone_number;
    const digitos =
      typeof exibido === 'string' ? exibido.replace(/\D/g, '') : '';

    return digitos || null;
  }

  async baixarMidia(
    clinicaId: string,
    mediaId: string,
  ): Promise<MidiaBaixada> {
    const { accessToken } = await this.credenciais.daEmpresa(clinicaId);

    if (!accessToken) {
      // Mesma escolha do envio simulado: sem isto o caminho inteiro de midia
      // (fila, disco, painel) so poderia ser exercitado com numero real.
      // Impossivel em producao, onde o boot exige as variaveis META_*.
      this.logger.warn(`Download simulado da midia ${mediaId} (sem META_ACCESS_TOKEN)`);

      return {
        conteudo: Buffer.from(conteudoSimulado(mediaId)),
        mime: 'text/plain',
        simulada: true,
      };
    }

    const { resposta: metadados, conteudo: dados } = await this.chamar(
      `https://graph.facebook.com/${VERSAO_GRAPH}/${encodeURIComponent(mediaId)}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      lerJson,
    );

    if (!metadados.ok) {
      throw new ErroDaMetaApi(
        `Nao foi possivel consultar a midia ${mediaId}`,
        metadados.status,
        erroDaResposta(metadados, dados).codigo,
      );
    }

    const url = typeof dados.url === 'string' ? dados.url : undefined;
    const mime =
      typeof dados.mime_type === 'string' ? dados.mime_type : undefined;

    if (!url) {
      throw new ErroDaMetaApi(
        `A Meta nao devolveu URL para a midia ${mediaId}`,
        metadados.status,
      );
    }

    const { resposta: arquivo, conteudo } = await this.chamar(
      url,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      async (resposta) =>
        resposta.ok ? Buffer.from(await resposta.arrayBuffer()) : undefined,
      true,
    );

    if (!arquivo.ok || !conteudo) {
      throw new ErroDaMetaApi(
        `Falha ao baixar a midia ${mediaId}`,
        arquivo.status,
      );
    }

    return {
      conteudo,
      mime: mime ?? arquivo.headers.get('content-type') ?? '',
      simulada: false,
    };
  }

  /**
   * Numero e token para falar pela empresa. `null` quando nao ha token nenhum,
   * nem dela nem da plataforma: so acontece em desenvolvimento, e o envio vira
   * simulado. Com token mas sem numero o envio falha com o motivo escrito, em
   * vez de sair pelo numero de outra empresa.
   */
  private async remetente(
    clinicaId: string,
  ): Promise<{ accessToken: string; phoneNumberId: string } | null> {
    const { accessToken, phoneNumberId, ativa } =
      await this.credenciais.daEmpresa(clinicaId);

    // Antes do simulado: desativada nao manda nem de mentira, para o teste
    // local mostrar o mesmo que a producao.
    if (!ativa) {
      throw new ErroDaMetaApi(
        'A empresa esta desativada na plataforma: nada sai pelo WhatsApp dela',
        409,
      );
    }

    if (!accessToken) return null;

    if (!phoneNumberId) {
      throw new ErroDaMetaApi(
        'A empresa ainda nao tem numero do WhatsApp ligado',
        409,
      );
    }

    return { accessToken, phoneNumberId };
  }

  private async enviar(
    clinicaId: string,
    corpo: Record<string, unknown>,
  ): Promise<ResultadoEnvio> {
    const remetente = await this.remetente(clinicaId);

    const payload = { messaging_product: 'whatsapp', ...corpo };

    if (!remetente) {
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

    const { accessToken, phoneNumberId } = remetente;
    const { resposta, conteudo: json } = await this.chamar(
      `https://graph.facebook.com/${VERSAO_GRAPH}/${phoneNumberId}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      },
      lerJson,
    );

    if (!resposta.ok) {
      throw erroDaResposta(resposta, json);
    }

    const mensagens = json.messages as { id?: string }[] | undefined;
    const waMessageId = mensagens?.[0]?.id;

    if (!waMessageId) {
      throw new ErroDaMetaApi('Resposta da Meta sem id de mensagem', 502);
    }

    return { waMessageId, simulado: false };
  }

  /**
   * Toda chamada a Graph passa por aqui, com teto de espera (Lote 2, achado
   * da bateria de falha): sem ele, uma conexao que a Meta deixa pendurada
   * segura o worker da fila para sempre, e bastam alguns para a ingestao
   * parar. O teto vale tambem para a leitura do corpo, que e onde um download
   * lento fica.
   */
  private async chamar<T>(
    url: string,
    init: RequestInit,
    ler: (resposta: Response) => Promise<T>,
    arquivo = false,
  ): Promise<{ resposta: Response; conteudo: T }> {
    const base =
      this.config.getOrThrow<MetaConfig>('meta').tempoLimiteMs ??
      TEMPO_LIMITE_PADRAO_MS;
    const limite = arquivo ? base * 4 : base;

    try {
      const resposta = await this.buscar(url, {
        ...init,
        signal: AbortSignal.timeout(limite),
      });

      return { resposta, conteudo: await ler(resposta) };
    } catch (erro) {
      // Por nome, e nao por `instanceof Error`: o DOMException do abort vem
      // do realm do Node e nao passa no instanceof dentro de outro contexto.
      const nome = (erro as { name?: unknown } | null)?.name;

      if (nome === 'TimeoutError' || nome === 'AbortError') {
        throw new ErroDaMetaApi(
          `A Meta nao respondeu em ${Math.round(limite / 1000)} s`,
          504,
        );
      }

      throw erro;
    }
  }
}

/**
 * Corpo da resposta da Graph. Corpo que nao e JSON (pagina de erro de proxy,
 * corte no meio) vira objeto vazio: quem decide e o status HTTP, e o erro
 * certo e "a Meta respondeu 502", nao um SyntaxError do JSON.parse.
 */
async function lerJson(resposta: Response): Promise<Record<string, unknown>> {
  const texto = await resposta.text();

  if (!texto) return {};

  try {
    const valor: unknown = JSON.parse(texto);

    return valor && typeof valor === 'object'
      ? (valor as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function erroDaResposta(
  resposta: Response,
  json: Record<string, unknown>,
): ErroDaMetaApi {
  const erro = (json.error ?? {}) as { message?: string; code?: number };

  return new ErroDaMetaApi(
    erro.message ?? `HTTP ${resposta.status}`,
    resposta.status,
    erro.code,
  );
}

/** Conteudo do arquivo de mentira, para o modo simulado ser reconhecivel. */
function conteudoSimulado(mediaId: string): string {
  return `Midia simulada (sem META_ACCESS_TOKEN). media_id=${mediaId}\n`;
}
