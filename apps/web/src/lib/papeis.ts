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

/**
 * O que cada papel alcança, para quem cadastra a equipe escolher (Lote 15).
 * Na ordem em que aparecem no campo: o mais comum primeiro.
 */
export const O_QUE_O_PAPEL_FAZ: Array<{ papel: PapelUsuario; faz: string }> = [
  {
    papel: 'ATENDENTE',
    faz: 'Responde as conversas, usa o Kanban e marca horários na agenda.',
  },
  {
    papel: 'DENTISTA',
    faz: 'Vê a agenda, mas não as conversas. Para receber horários, cadastre o nome também na aba Agenda.',
  },
  {
    papel: 'SUPERVISOR',
    faz: 'Tudo do atendente, mais o Dashboard, o roteiro do bot e a secretária de IA.',
  },
  {
    papel: 'ADMIN',
    faz: 'Acesso total à empresa: equipe, senhas e pedidos da LGPD.',
  },
];
