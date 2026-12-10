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

/** So os digitos, para o telefone casar mesmo com a mascara digitada. */
function apenasDigitos(texto: string): string {
  return texto.replace(/\D/g, '');
}

/**
 * As duas formas de um celular brasileiro: com e sem o nono digito.
 *
 * A Meta guarda o `wa_id` sem o nono para boa parte dos DDDs — enviamos para
 * 5595991110295 e o webhook voltou 559591110295. Mas o atendente digita o
 * numero como ele aparece no celular, com o nove. Sem gerar as duas formas o
 * paciente esta cadastrado e a busca jura que nao.
 */
export function variantesDeTelefone(digitos: string): string[] {
  const formas = new Set([digitos]);

  const comNono = /^55(\d{2})9(\d{8})$/.exec(digitos);
  if (comNono) {
    formas.add(`55${comNono[1]}${comNono[2]}`);
  }

  const semNono = /^55(\d{2})(\d{8})$/.exec(digitos);
  if (semNono) {
    formas.add(`55${semNono[1]}9${semNono[2]}`);
  }

  return [...formas];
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

  if (!telefone) {
    return false;
  }

  // So vale como telefone o termo sem letras: "maria 9" nao pode casar com todo
  // mundo que tem 9 no numero.
  if (/[a-z]/.test(alvo)) {
    return false;
  }

  const digitosDoTermo = apenasDigitos(alvo);
  if (!digitosDoTermo) {
    return false;
  }

  return variantesDeTelefone(apenasDigitos(telefone)).some((forma) =>
    forma.includes(digitosDoTermo),
  );
}
