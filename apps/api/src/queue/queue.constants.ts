/**
 * Nomes das filas BullMQ.
 *
 * A fila `system` existe para validar a infra (Fase 1). As filas de negocio
 * (ingestao de webhook, envio de mensagem, automacoes) entram nas Fases 4 e 11.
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
