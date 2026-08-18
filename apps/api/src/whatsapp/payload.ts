import { StatusEntrega, TipoMensagem } from '@prisma/client';
import { createHash } from 'node:crypto';

/**
 * Traducao do webhook da Cloud API para eventos que o resto do sistema entende
 * (ETP5).
 *
 * Tudo aqui e funcao pura: o formato da Meta e a parte mais instavel e mais
 * cheia de casos do fluxo, entao ela fica isolada e coberta por teste, sem
 * banco nem fila no caminho.
 *
 * Formato de entrada (resumido):
 *   entry[].changes[].value.messages[]   mensagem recebida
 *   entry[].changes[].value.statuses[]   callback de entrega/leitura
 *   entry[].changes[].value.metadata     phone_number_id (de qual numero e)
 *   entry[].changes[].value.contacts[]   nome de perfil do paciente
 */

export interface CorpoWebhookMeta {
  object?: string;
  entry?: EntradaMeta[];
}

interface EntradaMeta {
  id?: string;
  changes?: MudancaMeta[];
}

interface MudancaMeta {
  field?: string;
  value?: ValorMeta;
}

interface ValorMeta {
  messaging_product?: string;
  metadata?: { display_phone_number?: string; phone_number_id?: string };
  contacts?: ContatoMeta[];
  messages?: MensagemMeta[];
  statuses?: StatusMeta[];
  [chave: string]: unknown;
}

interface ContatoMeta {
  wa_id?: string;
  profile?: { name?: string };
}

interface MidiaMeta {
  id?: string;
  mime_type?: string;
  sha256?: string;
  caption?: string;
  filename?: string;
  voice?: boolean;
}

interface MensagemMeta {
  id?: string;
  from?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  image?: MidiaMeta;
  audio?: MidiaMeta;
  video?: MidiaMeta;
  document?: MidiaMeta;
  sticker?: MidiaMeta;
  location?: {
    latitude?: number;
    longitude?: number;
    name?: string;
    address?: string;
  };
  contacts?: unknown[];
  interactive?: {
    type?: string;
    button_reply?: { id?: string; title?: string };
    list_reply?: { id?: string; title?: string; description?: string };
  };
  button?: { payload?: string; text?: string };
  reaction?: { emoji?: string; message_id?: string };
  context?: { id?: string; from?: string };
  referral?: Record<string, unknown>;
  errors?: ErroMeta[];
}

interface StatusMeta {
  id?: string;
  status?: string;
  timestamp?: string;
  recipient_id?: string;
  errors?: ErroMeta[];
  conversation?: { id?: string; origin?: { type?: string } };
  pricing?: Record<string, unknown>;
}

interface ErroMeta {
  code?: number;
  title?: string;
  message?: string;
  error_data?: { details?: string };
}

export interface Midia {
  id: string;
  mime?: string;
  nome?: string;
  sha256?: string;
  legenda?: string;
}

export interface Localizacao {
  latitude?: number;
  longitude?: number;
  nome?: string;
  endereco?: string;
}

interface EventoBase {
  /** Chave que absorve o reenvio do mesmo webhook pela Meta. */
  chaveDedup: string;
  phoneNumberId?: string;
  wabaId?: string;
  /**
   * Envelope cru guardado em `webhook_eventos.payload`: junta o evento com o
   * `metadata` e o contato da mudanca a que ele pertencia. Guardar so o objeto
   * da mensagem perderia o nome de perfil do paciente, que vem em `contacts[]`
   * e que a Fase 5 usa para preencher o cadastro.
   */
  payload: Record<string, unknown>;
}

export interface EventoMensagemRecebida extends EventoBase {
  tipo: 'MENSAGEM_RECEBIDA';
  waMessageId: string;
  telefone: string;
  nomePerfil?: string;
  tipoMensagem: TipoMensagem;
  texto?: string;
  /** Id do botao/item de lista escolhido — a triagem da ETP11 depende dele. */
  respostaId?: string;
  midia?: Midia;
  localizacao?: Localizacao;
  /** Campo `referral`: origem do anuncio, fonte principal da ETP10. */
  referral?: Record<string, unknown>;
  /** Mensagem a que esta responde, quando o paciente usa "responder". */
  contextoWaMessageId?: string;
  enviadaEm: Date;
}

export interface EventoStatusMensagem extends EventoBase {
  tipo: 'STATUS_MENSAGEM';
  waMessageId: string;
  telefone?: string;
  status: StatusEntrega;
  ocorridoEm: Date;
  erro?: string;
}

export interface EventoOutro extends EventoBase {
  tipo: 'OUTRO';
  campo: string;
}

export type EventoWebhook =
  | EventoMensagemRecebida
  | EventoStatusMensagem
  | EventoOutro;

/** `type` da mensagem na Meta -> tipo do nosso enum. */
const TIPOS: Record<string, TipoMensagem> = {
  text: TipoMensagem.TEXTO,
  image: TipoMensagem.IMAGEM,
  audio: TipoMensagem.AUDIO,
  video: TipoMensagem.VIDEO,
  document: TipoMensagem.DOCUMENTO,
  sticker: TipoMensagem.STICKER,
  location: TipoMensagem.LOCALIZACAO,
  contacts: TipoMensagem.CONTATO,
  interactive: TipoMensagem.INTERATIVO,
  // Resposta rapida de template tambem e escolha de botao, do ponto de vista da
  // triagem.
  button: TipoMensagem.INTERATIVO,
};

const STATUS: Record<string, StatusEntrega> = {
  sent: StatusEntrega.ENVIADA,
  delivered: StatusEntrega.ENTREGUE,
  read: StatusEntrega.LIDA,
  failed: StatusEntrega.FALHOU,
};

/**
 * Ordem de avanco dos status. Serve para nao regredir uma mensagem ja lida
 * quando o callback de "sent" chega atrasado — a Meta nao garante ordem.
 */
const ORDEM: Record<StatusEntrega, number> = {
  [StatusEntrega.PENDENTE]: 0,
  [StatusEntrega.ENVIADA]: 1,
  [StatusEntrega.ENTREGUE]: 2,
  [StatusEntrega.LIDA]: 3,
  // FALHOU nao entra na escala: e terminal e sempre prevalece.
  [StatusEntrega.FALHOU]: 99,
  // INTERNA nao e envio: nenhum callback da Meta a alcanca.
  [StatusEntrega.INTERNA]: -1,
};

/** Status que podem ser sobrescritos por `novo`. */
export function statusSubstituiveis(novo: StatusEntrega): StatusEntrega[] {
  const substituiveis = Object.values(StatusEntrega).filter(
    (atual) => atual !== StatusEntrega.INTERNA,
  );

  if (novo === StatusEntrega.FALHOU) {
    return substituiveis;
  }

  return substituiveis.filter(
    (atual) => atual !== StatusEntrega.FALHOU && ORDEM[atual] < ORDEM[novo],
  );
}

function dataDeTimestamp(timestamp: string | undefined): Date {
  const segundos = Number(timestamp);

  // Sem timestamp utilizavel, o momento da ingestao e a melhor aproximacao.
  if (!Number.isFinite(segundos) || segundos <= 0) {
    return new Date();
  }

  return new Date(segundos * 1000);
}

function hashCurto(valor: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(valor) ?? '')
    .digest('hex')
    .slice(0, 32);
}

function primeiroErro(erros: ErroMeta[] | undefined): string | undefined {
  const erro = erros?.[0];

  if (!erro) {
    return undefined;
  }

  const detalhe = erro.error_data?.details ?? erro.message ?? erro.title;

  return [erro.code, detalhe].filter(Boolean).join(' - ') || undefined;
}

function extrairMidia(mensagem: MensagemMeta): MidiaMeta | undefined {
  return (
    mensagem.image ??
    mensagem.audio ??
    mensagem.video ??
    mensagem.document ??
    mensagem.sticker
  );
}

function textoDaMensagem(mensagem: MensagemMeta): string | undefined {
  const interativo = mensagem.interactive;

  return (
    mensagem.text?.body ??
    interativo?.button_reply?.title ??
    interativo?.list_reply?.title ??
    mensagem.button?.text ??
    extrairMidia(mensagem)?.caption ??
    mensagem.reaction?.emoji ??
    mensagem.location?.name ??
    undefined
  );
}

function respostaIdDaMensagem(mensagem: MensagemMeta): string | undefined {
  return (
    mensagem.interactive?.button_reply?.id ??
    mensagem.interactive?.list_reply?.id ??
    mensagem.button?.payload ??
    undefined
  );
}

function converterMensagem(
  mensagem: MensagemMeta,
  valor: ValorMeta,
  wabaId: string | undefined,
): EventoWebhook | undefined {
  const waMessageId = mensagem.id;
  const telefone = mensagem.from;

  // Sem id nao ha como deduplicar, e sem telefone nao ha de quem e a mensagem:
  // nos dois casos o evento vai para OUTRO em vez de ser descartado em silencio.
  if (!waMessageId || !telefone) {
    return {
      tipo: 'OUTRO',
      campo: 'messages:incompleta',
      chaveDedup: `outro:messages:${hashCurto(mensagem)}`,
      phoneNumberId: valor.metadata?.phone_number_id,
      wabaId,
      payload: { metadata: valor.metadata, mensagem },
    };
  }

  const contato = valor.contacts?.find((item) => item.wa_id === telefone);
  const midia = extrairMidia(mensagem);
  const tipoMeta = mensagem.type ?? '';

  return {
    tipo: 'MENSAGEM_RECEBIDA',
    chaveDedup: `msg:${waMessageId}`,
    phoneNumberId: valor.metadata?.phone_number_id,
    wabaId,
    payload: { metadata: valor.metadata, contato, mensagem },
    waMessageId,
    telefone,
    nomePerfil: contato?.profile?.name,
    tipoMensagem: TIPOS[tipoMeta] ?? TipoMensagem.DESCONHECIDO,
    texto: textoDaMensagem(mensagem),
    respostaId: respostaIdDaMensagem(mensagem),
    ...(midia?.id
      ? {
          midia: {
            id: midia.id,
            mime: midia.mime_type,
            nome: midia.filename,
            sha256: midia.sha256,
            legenda: midia.caption,
          },
        }
      : {}),
    ...(mensagem.location
      ? {
          localizacao: {
            latitude: mensagem.location.latitude,
            longitude: mensagem.location.longitude,
            nome: mensagem.location.name,
            endereco: mensagem.location.address,
          },
        }
      : {}),
    ...(mensagem.referral ? { referral: mensagem.referral } : {}),
    ...(mensagem.context?.id ? { contextoWaMessageId: mensagem.context.id } : {}),
    enviadaEm: dataDeTimestamp(mensagem.timestamp),
  };
}

function converterStatus(
  status: StatusMeta,
  valor: ValorMeta,
  wabaId: string | undefined,
): EventoWebhook {
  const waMessageId = status.id;
  const mapeado = status.status ? STATUS[status.status] : undefined;

  if (!waMessageId || !mapeado) {
    return {
      tipo: 'OUTRO',
      campo: `statuses:${status.status ?? 'desconhecido'}`,
      chaveDedup: `outro:statuses:${hashCurto(status)}`,
      phoneNumberId: valor.metadata?.phone_number_id,
      wabaId,
      payload: { metadata: valor.metadata, status },
    };
  }

  return {
    tipo: 'STATUS_MENSAGEM',
    // Cada transicao de status acontece uma vez por mensagem, entao a chave nao
    // inclui o timestamp: reenvio do mesmo status e a duplicata que queremos
    // absorver.
    chaveDedup: `status:${waMessageId}:${mapeado}`,
    phoneNumberId: valor.metadata?.phone_number_id,
    wabaId,
    payload: { metadata: valor.metadata, status },
    waMessageId,
    telefone: status.recipient_id,
    status: mapeado,
    ocorridoEm: dataDeTimestamp(status.timestamp),
    erro: primeiroErro(status.errors),
  };
}

/**
 * Achata o webhook em uma lista de eventos. Um unico POST pode trazer varias
 * entradas, varias mudancas e varias mensagens.
 */
export function extrairEventos(corpo: CorpoWebhookMeta): EventoWebhook[] {
  const eventos: EventoWebhook[] = [];

  for (const entrada of corpo.entry ?? []) {
    const wabaId = entrada.id;

    for (const mudanca of entrada.changes ?? []) {
      const valor = mudanca.value ?? {};
      const campo = mudanca.field ?? 'desconhecido';

      const mensagens = valor.messages ?? [];
      const statuses = valor.statuses ?? [];

      for (const mensagem of mensagens) {
        const evento = converterMensagem(mensagem, valor, wabaId);
        if (evento) {
          eventos.push(evento);
        }
      }

      for (const status of statuses) {
        eventos.push(converterStatus(status, valor, wabaId));
      }

      // Notificacoes que nao sao mensagem nem status (aprovacao de template,
      // alertas da conta) ficam registradas para auditoria.
      if (mensagens.length === 0 && statuses.length === 0) {
        eventos.push({
          tipo: 'OUTRO',
          campo,
          chaveDedup: `outro:${campo}:${hashCurto(valor)}`,
          phoneNumberId: valor.metadata?.phone_number_id,
          wabaId,
          payload: valor as Record<string, unknown>,
        });
      }
    }
  }

  return eventos;
}

/**
 * Mesma forma dos eventos, com as datas em ISO: o payload de um job atravessa o
 * Redis como JSON, e um `Date` volta como string. Converter de proposito evita
 * o tipo mentir sobre o que o worker recebe.
 */
export type EventoWebhookSerializado =
  | (Omit<EventoMensagemRecebida, 'enviadaEm'> & { enviadaEm: string })
  | (Omit<EventoStatusMensagem, 'ocorridoEm'> & { ocorridoEm: string })
  | EventoOutro;

export function serializarEvento(
  evento: EventoWebhook,
): EventoWebhookSerializado {
  if (evento.tipo === 'MENSAGEM_RECEBIDA') {
    return { ...evento, enviadaEm: evento.enviadaEm.toISOString() };
  }

  if (evento.tipo === 'STATUS_MENSAGEM') {
    return { ...evento, ocorridoEm: evento.ocorridoEm.toISOString() };
  }

  return evento;
}

/** Momento em que o evento aconteceu, qualquer que seja o tipo. */
export function momentoDoEvento(evento: EventoWebhookSerializado): Date {
  if (evento.tipo === 'MENSAGEM_RECEBIDA') {
    return new Date(evento.enviadaEm);
  }

  if (evento.tipo === 'STATUS_MENSAGEM') {
    return new Date(evento.ocorridoEm);
  }

  return new Date();
}

/**
 * Reconstroi o evento a partir do envelope guardado em `webhook_eventos.payload`.
 *
 * Usado para reprocessar um evento que ficou pendente ou falhou, sem depender do
 * job original no Redis — e reaproveitando o mesmo parser da ingestao, para que
 * nao existam duas interpretacoes do payload da Meta no codigo.
 */
export function eventoDoEnvelope(
  envelope: unknown,
): EventoWebhook | undefined {
  if (!envelope || typeof envelope !== 'object') {
    return undefined;
  }

  const { metadata, contato, mensagem, status } = envelope as {
    metadata?: ValorMeta['metadata'];
    contato?: ContatoMeta;
    mensagem?: MensagemMeta;
    status?: StatusMeta;
  };

  if (!mensagem && !status) {
    return undefined;
  }

  return extrairEventos({
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata,
              ...(contato ? { contacts: [contato] } : {}),
              ...(mensagem ? { messages: [mensagem] } : {}),
              ...(status ? { statuses: [status] } : {}),
            },
          },
        ],
      },
    ],
  })[0];
}
