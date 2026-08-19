/**
 * Busca por nome sobre campo cifrado (ETP15).
 *
 * Consequencia direta de cifrar `clientes.nome`: o Postgres nao consegue mais
 * fazer `ILIKE '%maria%'` — cada linha tem um IV proprio, entao nem os bytes de
 * dois "Maria" iguais coincidem. Nenhuma solucao devolve o `contains` original:
 *   - indice cego (HMAC do nome) so acha o nome inteiro, nao um pedaco;
 *   - cifra deterministica devolveria o `contains` de igualdade, mas ao custo de
 *     nomes iguais virarem bytes iguais, que e metade do que a cifragem protege.
 *
 * O que fica: o telefone (em claro) continua filtrando no banco, e o nome e
 * filtrado na aplicacao depois de decifrado, sobre uma janela limitada das
 * conversas mais recentes. Para uma clinica isso e o resultado completo; quando
 * o produto virar SaaS com base grande, o certo e um indice cego por token
 * normalizado — anotado como divida da fase, nao como esquecimento.
 */

/** Quantas linhas recentes a busca varre antes de filtrar em memoria. */
export const JANELA_DE_BUSCA = 500;

export function normalizarParaBusca(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

/** Verdadeiro quando o termo aparece no nome (sem acento) ou no telefone. */
export function combinaComBusca(
  termo: string,
  nome: string | null | undefined,
  telefone: string | null | undefined,
): boolean {
  const alvo = normalizarParaBusca(termo);

  if (!alvo) {
    return true;
  }

  if (nome && normalizarParaBusca(nome).includes(alvo)) {
    return true;
  }

  return Boolean(telefone?.includes(alvo));
}
