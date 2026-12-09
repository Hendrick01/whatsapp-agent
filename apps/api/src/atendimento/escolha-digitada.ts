/**
 * Resposta digitada vale como escolha (Lote 2, item 6 do comparativo com o
 * guia de plataforma de atendimento; muda a decisao de "so botao" da Fase 6).
 *
 * Quem digita "implante" em vez de tocar na lista quer dizer exatamente
 * "Implante"; recusar e pedir para tocar no botao so gasta uma volta (e um
 * balao pago). O que continua recusado: frase livre ("quero ver implante e
 * clareamento"), texto que casa com mais de uma opcao e texto que nao casa
 * com nenhuma. Nesses casos o bot pede de novo, como antes.
 *
 * Tres jeitos de casar, do mais exato ao mais solto, cada um so valendo se
 * apontar para uma unica opcao:
 * 1. o titulo inteiro ("aparelho / ortodontia");
 * 2. uma das partes separadas por barra ("carie" em "Restauracao / carie");
 * 3. uma palavra so, que seja palavra significativa de um titulo ("canal",
 *    "implantes").
 *
 * Tudo comparado sem acento, sem maiuscula e sem pontuacao.
 */

export interface OpcaoDigitavel {
  id: string;
  titulo: string;
}

/** Palavras que nao identificam opcao nenhuma ("de", "e"...). */
const VAZIAS = new Set([
  'a',
  'o',
  'as',
  'os',
  'de',
  'da',
  'do',
  'das',
  'dos',
  'e',
  'ou',
  'em',
  'com',
  'para',
  'pra',
  'um',
  'uma',
]);

export function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function partes(titulo: string): string[] {
  return titulo
    .split('/')
    .map(normalizar)
    .filter((parte) => parte !== '');
}

function palavras(titulo: string): string[] {
  return normalizar(titulo)
    .split(' ')
    .filter((palavra) => palavra.length >= 3 && !VAZIAS.has(palavra));
}

/** A opcao, se o criterio apontar para exatamente uma; senao nada. */
function unica<T>(achadas: T[]): T | undefined {
  return achadas.length === 1 ? achadas[0] : undefined;
}

export function escolhaPorTexto<T extends OpcaoDigitavel>(
  texto: string | undefined,
  opcoes: T[],
): T | undefined {
  const digitado = normalizar(texto ?? '');

  if (digitado === '') {
    return undefined;
  }

  // Um criterio que acha alguma coisa decide: se achou mais de uma opcao, e
  // ambiguo, e um criterio mais solto nao pode desempatar por acaso.
  const porTitulo = opcoes.filter(
    (opcao) => normalizar(opcao.titulo) === digitado,
  );
  if (porTitulo.length > 0) return unica(porTitulo);

  const porParte = opcoes.filter((opcao) =>
    partes(opcao.titulo).includes(digitado),
  );
  if (porParte.length > 0) return unica(porParte);

  if (digitado.includes(' ')) {
    return undefined;
  }

  // Plural simples: "implantes", "aparelhos".
  const candidatas = digitado.endsWith('s')
    ? [digitado, digitado.slice(0, -1)]
    : [digitado];

  return unica(
    opcoes.filter((opcao) =>
      palavras(opcao.titulo).some((palavra) => candidatas.includes(palavra)),
    ),
  );
}
