/**
 * Regras do atalho das respostas rapidas (Lote 2, item 7).
 *
 * O atendente digita "/pix" no painel e a resposta pronta entra no lugar. O
 * atalho e guardado sem a barra, minusculo e sem acento, para "/Endereço" e
 * "/endereco" serem o mesmo.
 */

export const ATALHO_MAXIMO = 30;
export const TEXTO_MAXIMO = 4096;
/** Mais que isso a lista do painel deixa de ajudar. */
export const RESPOSTAS_POR_CLINICA = 300;

const FORMATO = /^[a-z0-9][a-z0-9_-]*$/;

export function normalizarAtalho(atalho: string): string {
  return atalho
    .trim()
    .replace(/^\/+/, '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/** Motivo da recusa, ou `null` se o atalho (ja normalizado) serve. */
export function problemaNoAtalho(atalho: string): string | null {
  if (atalho.length < 2 || atalho.length > ATALHO_MAXIMO) {
    return `O atalho precisa ter de 2 a ${ATALHO_MAXIMO} caracteres`;
  }

  if (!FORMATO.test(atalho)) {
    return 'Use no atalho só letras, números, hífen e sublinhado, sem espaço';
  }

  return null;
}
