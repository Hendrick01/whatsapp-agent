import { SetMetadata } from '@nestjs/common';

export const AUDITORIA_KEY = 'auditoria:config';
export const SEM_AUDITORIA_KEY = 'auditoria:ignorar';

export interface ConfigDeAuditoria {
  /** Nome do recurso na trilha. Sem isso, sai do primeiro trecho da rota. */
  recurso?: string;
  /** Audita tambem o GET desta rota (leitura de dado sensivel). */
  incluirLeitura?: boolean;
}

/**
 * Ajusta como a rota entra na trilha. So e necessario quando o padrao nao serve:
 * escritas ja sao auditadas sozinhas, e o nome do recurso sai da propria rota.
 */
export const Auditar = (config: ConfigDeAuditoria = {}) =>
  SetMetadata(AUDITORIA_KEY, config);

/**
 * Tira a rota da trilha. Reservado para o que e ruido de infraestrutura e nao
 * acesso a dado — healthcheck, presenca do atendente, ping de fila.
 */
export const SemAuditoria = () => SetMetadata(SEM_AUDITORIA_KEY, true);
