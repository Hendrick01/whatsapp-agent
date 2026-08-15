export type Estado = 'up' | 'down';

export interface CheckResult {
  status: Estado;
  latenciaMs: number;
  erro?: string;
  detalhes?: Record<string, unknown>;
}

export interface HealthResponse {
  status: Estado;
  ambiente: string;
  uptimeSegundos: number;
  verificadoEm: string;
  checks: Record<string, CheckResult>;
}

export interface LogEntry {
  id: number;
  evento: string;
  detalhe: string;
  em: string;
}
