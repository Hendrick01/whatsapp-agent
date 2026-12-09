import type { PapelUsuario } from '../types';

/**
 * Como cada papel aparece no painel (Lote 7). O valor guardado continua o
 * mesmo — DENTISTA e quem tem agenda —, mas a tela fala de qualquer ramo.
 */
export const ROTULO_DO_PAPEL: Record<PapelUsuario, string> = {
  ADMIN: 'Administrador',
  SUPERVISOR: 'Supervisão',
  ATENDENTE: 'Atendente',
  DENTISTA: 'Profissional',
};
