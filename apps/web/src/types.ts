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

export type PapelUsuario = 'ADMIN' | 'SUPERVISOR' | 'ATENDENTE' | 'DENTISTA';

export interface UsuarioPublico {
  id: string;
  nome: string;
  email: string;
  papel: PapelUsuario;
  ativo: boolean;
  clinicaId: string;
}

export interface Sessao {
  accessToken: string;
  refreshToken: string;
  usuario: UsuarioPublico;
}

export interface LogEntry {
  id: number;
  evento: string;
  detalhe: string;
  em: string;
}
