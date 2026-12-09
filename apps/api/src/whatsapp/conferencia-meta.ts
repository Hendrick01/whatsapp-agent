import { StatusAprovacaoMeta } from '@prisma/client';
import { VERSAO_GRAPH } from './meta-api.client';

/**
 * Conferencia da configuracao na Meta (Lote 1, `npm run meta:conferir`).
 *
 * O guia de plataforma de atendimento lista o que costuma dar errado na
 * integracao com a Cloud API: token vencido, numero de outra WABA, app sem
 * inscricao no webhook, template que so existe de um lado. Cada um desses so
 * aparecia como "mensagem que nao chegou". Aqui viram uma lista legivel antes
 * de o paciente perceber.
 *
 * So le (GET): nao muda nada na Meta. O token vai no cabecalho e nunca e
 * impresso — nem dentro de mensagem de erro.
 */

export type Nivel = 'ok' | 'info' | 'aviso' | 'erro';

export interface ItemDaConferencia {
  nivel: Nivel;
  texto: string;
}

/** Template como esta no nosso banco, para comparar com o da Meta. */
export interface TemplateLocal {
  /** Nome registrado na Meta (`meta_template_name`, ou o nome interno). */
  nome: string;
  idioma: string;
  status: StatusAprovacaoMeta;
}

export interface EntradaDaConferencia {
  token: string;
  phoneNumberId: string;
  wabaId: string;
  /** Templates da clinica; `undefined` pula a comparacao. */
  templatesLocais?: TemplateLocal[];
  /** Raiz da Graph API, com versao. Troca so em teste. */
  graphUrl?: string;
  buscar: typeof fetch;
}

interface ErroGraph {
  message?: string;
  code?: number;
  error_subcode?: number;
  fbtrace_id?: string;
}

/** Falha de uma chamada a Graph, ja com a explicacao para quem le. */
export class FalhaNaGraph extends Error {
  constructor(
    readonly status: number,
    readonly codigo: number | undefined,
    mensagem: string,
  ) {
    super(mensagem);
    this.name = 'FalhaNaGraph';
  }
}

/** Quantas paginas de templates ler, no maximo (100 por pagina). */
const MAXIMO_DE_PAGINAS = 10;

const MOEDA_DOS_PRECOS = 'BRL';

/**
 * O que fazer para cada codigo de erro da Graph que aparece na pratica. A
 * mensagem crua da Meta vem junto, mas sozinha ela raramente diz o proximo
 * passo.
 */
export function explicarErroDaGraph(
  codigo: number | undefined,
  status: number,
): string {
  switch (codigo) {
    case 190:
      return 'token invalido ou expirado: gere um token permanente de System User no Business Manager e troque META_ACCESS_TOKEN';
    case 100:
      return 'id inexistente, ou o token nao enxerga esse objeto: confira META_PHONE_NUMBER_ID / META_WABA_ID (ou os ids da clinica) e se o System User tem acesso a essa WABA';
    case 10:
    case 200:
      return 'permissao faltando: o token precisa de whatsapp_business_management e whatsapp_business_messaging';
    case 4:
    case 80007:
      return 'limite de chamadas da Meta atingido: tente de novo em alguns minutos';
    default:
      return status >= 500
        ? 'a Meta respondeu com erro interno: tente de novo mais tarde'
        : 'erro nao previsto: veja a mensagem da Meta';
  }
}

function semToken(texto: string, token: string): string {
  return token ? texto.split(token).join('***') : texto;
}

async function lerGraph<T>(
  entrada: EntradaDaConferencia,
  caminhoOuUrl: string,
): Promise<T> {
  const raiz = entrada.graphUrl ?? `https://graph.facebook.com/${VERSAO_GRAPH}`;
  const url = caminhoOuUrl.startsWith('http')
    ? caminhoOuUrl
    : `${raiz.replace(/\/$/, '')}/${caminhoOuUrl}`;

  // O `paging.next` vem da resposta; o token so segue para a mesma origem da
  // Graph configurada, nunca para um endereco que a resposta mandar.
  if (new URL(url).origin !== new URL(raiz).origin) {
    throw new FalhaNaGraph(
      0,
      undefined,
      `paginacao apontou para outra origem (${new URL(url).origin}); parei antes de enviar o token`,
    );
  }

  let resposta: Response;

  try {
    resposta = await entrada.buscar(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${entrada.token}` },
    });
  } catch (causa) {
    throw new FalhaNaGraph(
      0,
      undefined,
      semToken(
        `sem conexao com a Graph API (${causa instanceof Error ? causa.message : String(causa)})`,
        entrada.token,
      ),
    );
  }

  const corpo = (await resposta.json().catch(() => ({}))) as {
    error?: ErroGraph;
  } & T;

  if (!resposta.ok || corpo.error) {
    const erro = corpo.error ?? {};
    const explicacao = explicarErroDaGraph(erro.code, resposta.status);
    const daMeta = erro.message ? ` — Meta: "${erro.message}"` : '';
    const rastro = erro.fbtrace_id ? ` (fbtrace_id ${erro.fbtrace_id})` : '';

    throw new FalhaNaGraph(
      resposta.status,
      erro.code,
      semToken(
        `HTTP ${resposta.status}${erro.code ? `, codigo ${erro.code}` : ''}: ${explicacao}${daMeta}${rastro}`,
        entrada.token,
      ),
    );
  }

  return corpo;
}

/** Status de template da Meta na nossa enumeracao. */
export function statusLocalDaMeta(
  status: string,
): StatusAprovacaoMeta | undefined {
  switch (status) {
    case 'APPROVED':
      return StatusAprovacaoMeta.APROVADO;
    case 'PENDING':
    case 'IN_APPEAL':
      return StatusAprovacaoMeta.PENDENTE;
    case 'REJECTED':
      return StatusAprovacaoMeta.REJEITADO;
    case 'PAUSED':
      return StatusAprovacaoMeta.PAUSADO;
    case 'DISABLED':
    case 'ARCHIVED':
    case 'DELETED':
    case 'PENDING_DELETION':
      return StatusAprovacaoMeta.DESATIVADO;
    default:
      return undefined;
  }
}

interface TemplateDaMeta {
  name: string;
  language: string;
  status: string;
  category?: string;
}

/** Compara os templates dos dois lados. */
export function compararTemplates(
  locais: TemplateLocal[],
  daMeta: TemplateDaMeta[],
): ItemDaConferencia[] {
  const itens: ItemDaConferencia[] = [];
  const chave = (nome: string, idioma: string) => `${nome}|${idioma}`;
  const meta = new Map(daMeta.map((t) => [chave(t.name, t.language), t]));
  const nossos = new Set(locais.map((t) => chave(t.nome, t.idioma)));

  for (const local of locais) {
    const remoto = meta.get(chave(local.nome, local.idioma));

    if (!remoto) {
      itens.push({
        nivel: local.status === StatusAprovacaoMeta.APROVADO ? 'erro' : 'aviso',
        texto: `template "${local.nome}" (${local.idioma}) esta no painel como ${local.status} mas nao existe na Meta: o envio dele vai falhar`,
      });
      continue;
    }

    const esperado = statusLocalDaMeta(remoto.status);

    if (esperado === local.status) {
      itens.push({
        nivel: 'ok',
        texto: `template "${local.nome}" (${local.idioma}): ${remoto.status} na Meta, ${local.status} no painel`,
      });
    } else {
      itens.push({
        nivel: 'aviso',
        texto: `template "${local.nome}" (${local.idioma}): ${remoto.status} na Meta, mas ${local.status} no painel — confira se a assinatura do webhook inclui message_template_status_update`,
      });
    }
  }

  const soNaMeta = daMeta.filter((t) => !nossos.has(chave(t.name, t.language)));

  if (soNaMeta.length > 0) {
    itens.push({
      nivel: 'info',
      texto: `${soNaMeta.length} template(s) so na Meta, sem cadastro no painel: ${soNaMeta
        .slice(0, 10)
        .map((t) => `${t.name} (${t.language})`)
        .join(', ')}${soNaMeta.length > 10 ? '…' : ''}`,
    });
  }

  return itens;
}

/**
 * Roda a conferencia inteira. Cada etapa que falha vira um item de erro e a
 * conferencia segue para as outras: um id errado nao esconde o resto.
 */
export async function conferirMeta(
  entrada: EntradaDaConferencia,
): Promise<ItemDaConferencia[]> {
  const itens: ItemDaConferencia[] = [];
  const faltando = (
    [
      ['token', entrada.token],
      ['phone number id', entrada.phoneNumberId],
      ['WABA id', entrada.wabaId],
    ] as const
  ).filter(([, valor]) => !valor);

  if (faltando.length > 0) {
    return [
      {
        nivel: 'erro',
        texto: `configuracao incompleta: falta ${faltando.map(([nome]) => nome).join(', ')}`,
      },
    ];
  }

  // Token invalido derruba todas as chamadas do mesmo jeito: repetir o erro
  // em cada etapa so esconde a causa.
  let tokenInvalido = false;

  const etapa = async (
    nome: string,
    executar: () => Promise<void>,
  ): Promise<boolean> => {
    if (tokenInvalido) return false;

    try {
      await executar();
      return true;
    } catch (erro) {
      tokenInvalido = erro instanceof FalhaNaGraph && erro.codigo === 190;
      itens.push({
        nivel: 'erro',
        texto: `${nome}: ${erro instanceof Error ? semToken(erro.message, entrada.token) : String(erro)}`,
      });
      return false;
    }
  };

  await etapa('numero', async () => {
    const numero = await lerGraph<{
      display_phone_number?: string;
      verified_name?: string;
      quality_rating?: string;
      name_status?: string;
    }>(
      entrada,
      `${encodeURIComponent(entrada.phoneNumberId)}?fields=display_phone_number,verified_name,quality_rating,name_status`,
    );

    itens.push({
      nivel: 'ok',
      texto: `numero ${numero.display_phone_number ?? '?'} ("${numero.verified_name ?? '?'}")`,
    });

    if (numero.quality_rating && numero.quality_rating !== 'GREEN') {
      itens.push({
        nivel: 'aviso',
        texto: `qualidade do numero ${numero.quality_rating}: a Meta pode reduzir o limite de envio; reveja os disparos de marketing`,
      });
    }

    if (numero.name_status && numero.name_status !== 'APPROVED') {
      itens.push({
        nivel: 'aviso',
        texto: `nome de exibicao com status ${numero.name_status}: ate aprovar, o paciente ve so o numero`,
      });
    }
  });

  await etapa('WABA', async () => {
    const waba = await lerGraph<{
      name?: string;
      currency?: string;
      timezone_id?: string;
    }>(
      entrada,
      `${encodeURIComponent(entrada.wabaId)}?fields=name,currency,timezone_id`,
    );

    itens.push({
      nivel: 'ok',
      texto: `WABA "${waba.name ?? '?'}", moeda ${waba.currency ?? '?'}`,
    });

    if (waba.currency && waba.currency !== MOEDA_DOS_PRECOS) {
      itens.push({
        nivel: 'aviso',
        texto: `a WABA e cobrada em ${waba.currency}, mas os precos META_PRECO_* sao em reais: o custo no dashboard nao bate com a fatura ate converter os precos`,
      });
    }
  });

  await etapa('numero na WABA', async () => {
    const numeros = await lerGraph<{ data?: Array<{ id: string }> }>(
      entrada,
      `${encodeURIComponent(entrada.wabaId)}/phone_numbers?fields=id,display_phone_number`,
    );

    if ((numeros.data ?? []).some((n) => n.id === entrada.phoneNumberId)) {
      itens.push({ nivel: 'ok', texto: 'o numero pertence a essa WABA' });
    } else {
      itens.push({
        nivel: 'erro',
        texto:
          'o numero nao pertence a essa WABA: templates e eventos da WABA nao vao casar com a clinica',
      });
    }
  });

  await etapa('inscricao do webhook', async () => {
    const apps = await lerGraph<{
      data?: Array<{ whatsapp_business_api_data?: { name?: string } }>;
    }>(entrada, `${encodeURIComponent(entrada.wabaId)}/subscribed_apps`);

    const nomes = (apps.data ?? []).map(
      (app) => app.whatsapp_business_api_data?.name ?? '?',
    );

    if (nomes.length === 0) {
      itens.push({
        nivel: 'erro',
        texto:
          'nenhum app inscrito na WABA: o webhook nao recebe mensagem nenhuma (POST /{waba-id}/subscribed_apps)',
      });
    } else {
      itens.push({
        nivel: 'ok',
        texto: `app(s) inscrito(s) na WABA: ${nomes.join(', ')}`,
      });
    }

    // Os campos assinados ficam no app, e ler o app exige outro tipo de token.
    itens.push({
      nivel: 'info',
      texto:
        'no painel do app, em WhatsApp > Configuracao, confira os campos assinados: messages, message_template_status_update e template_category_update',
    });
  });

  if (entrada.templatesLocais !== undefined) {
    const locais = entrada.templatesLocais;

    await etapa('templates', async () => {
      const daMeta: TemplateDaMeta[] = [];
      let proxima: string | undefined = `${encodeURIComponent(
        entrada.wabaId,
      )}/message_templates?fields=name,language,status,category&limit=100`;

      for (let pagina = 0; proxima && pagina < MAXIMO_DE_PAGINAS; pagina += 1) {
        const resposta: {
          data?: TemplateDaMeta[];
          paging?: { next?: string };
        } = await lerGraph(entrada, proxima);

        daMeta.push(...(resposta.data ?? []));
        proxima = resposta.paging?.next;
      }

      itens.push(...compararTemplates(locais, daMeta));
    });
  }

  return itens;
}
