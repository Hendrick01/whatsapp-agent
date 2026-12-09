import { EventoWebhookSerializado } from '../whatsapp/payload';

/**
 * Nomes das filas BullMQ.
 *
 * A fila `system` existe para validar a infra (Fase 1); `whatsapp` carrega a
 * ingestao do webhook (Fase 4). Envio de mensagem e automacoes ganham as suas
 * nas Fases 6 e 11.
 */
export const SYSTEM_QUEUE = 'system';

export const SystemJob = {
  PING: 'ping',
} as const;

export type SystemJobName = (typeof SystemJob)[keyof typeof SystemJob];

export interface SystemPingPayload {
  origem: string;
  enviadoEm: string;
}

/** Fila de ingestao do webhook da Meta (ETP5). */
export const WHATSAPP_QUEUE = 'whatsapp';

export const WhatsappJob = {
  EVENTO: 'evento',
} as const;

export type WhatsappJobName =
  (typeof WhatsappJob)[keyof typeof WhatsappJob];

/**
 * Um job por evento do webhook. O `jobId` usado no enfileiramento e a
 * `chaveDedup` do evento, entao a propria fila recusa a duplicata que a Meta
 * reenvia; a unique de `webhook_eventos` cobre o caso em que o job antigo ja saiu
 * do Redis.
 */
export interface WhatsappEventoPayload {
  clinicaId: string;
  evento: EventoWebhookSerializado;
  recebidoEm: string;
}

/** Fila de manutencao do atendimento (ETP8): varredura de auto-liberacao. */
export const FILA_QUEUE = 'fila';

export const FilaJob = {
  MANUTENCAO: 'manutencao',
} as const;

/** Fila da varredura de automacoes (ETP14). */
export const AUTOMACOES_QUEUE = 'automacoes';

export const AutomacaoJob = {
  VARREDURA: 'varredura',
} as const;

/**
 * Fila da varredura de retencao da LGPD (ETP15). Separada das automacoes porque
 * a cadencia e outra: automacao mede minutos, retencao mede meses — varrer a
 * base inteira de dois em dois minutos so gastaria banco.
 */
export const LGPD_QUEUE = 'lgpd';

export const LgpdJob = {
  RETENCAO: 'retencao',
} as const;

/**
 * Fila do download de midia (Fase 15). Separada da ingestao porque baixar um
 * video de 16 MB nao pode segurar a fila que recebe as mensagens.
 */
export const MIDIA_QUEUE = 'midia';

export const MidiaJob = {
  BAIXAR: 'baixar',
} as const;

export interface MidiaPayload {
  clinicaId: string;
  mensagemId: string;
}

/**
 * Fila do assistente de IA (Lote 3). Separada porque o modelo pode levar
 * segundos para responder, e a ingestao nao pode esperar por ele.
 */
export const ASSISTENTE_QUEUE = 'assistente';

export const AssistenteJob = {
  SUGERIR: 'sugerir',
} as const;

export interface AssistentePayload {
  clinicaId: string;
  conversaId: string;
  mensagemId: string;
}

/**
 * Fila da transcricao de audio (Lote 3). Um audio de minutos leva segundos
 * para transcrever: nao pode segurar a fila de midia.
 */
export const TRANSCRICAO_QUEUE = 'transcricao';

export const TranscricaoJob = {
  TRANSCREVER: 'transcrever',
} as const;

export interface TranscricaoPayload {
  clinicaId: string;
  mensagemId: string;
}
