import type { ChaveDeTexto, RoteiroDoBot, VariavelDoTexto } from '../types';

/**
 * Mesma troca de variáveis da API (`apps/api/src/roteiro/roteiro.ts`), para a
 * prévia acompanhar a digitação sem ir ao servidor a cada tecla. Os testes dos
 * dois lados usam os mesmos casos; quem mudar um muda o outro.
 */

const VARIAVEL = /\{([A-Za-z]+)\}/g;
const OPCIONAL = /\[([^\]]*)\]/g;

export const IDADE_MINIMA = 1;
export const IDADE_MAXIMA = 120;

export function renderizar(
  modelo: string,
  valores: Partial<Record<VariavelDoTexto, string | undefined>>,
): string {
  const valor = (nome: string): string =>
    (valores[nome as VariavelDoTexto] ?? '').trim();

  const comOpcionais = modelo.replace(OPCIONAL, (_, trecho: string) =>
    [...trecho.matchAll(VARIAVEL)].every(([, nome]) => valor(nome) !== '')
      ? trecho
      : '',
  );

  return comOpcionais
    .replace(VARIAVEL, (_, nome: string) => valor(nome))
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function textoDoBot(
  roteiro: RoteiroDoBot,
  chave: ChaveDeTexto,
  valores: Partial<Record<VariavelDoTexto, string | undefined>> = {},
): string {
  return renderizar(roteiro.textos[chave], {
    rotuloLista: roteiro.rotuloLista,
    idadeMinima: String(IDADE_MINIMA),
    idadeMaxima: String(IDADE_MAXIMA),
    ...valores,
  });
}

/** Trecho do texto do WhatsApp: `*negrito*` e `_itálico_` viram estilo. */
export interface TrechoFormatado {
  texto: string;
  negrito?: boolean;
  italico?: boolean;
}

/**
 * Formatação mínima do WhatsApp para a prévia mostrar o que o paciente vê:
 * `*negrito*` e `_itálico_`, sem aninhar. O resto sai como foi escrito.
 */
export function formatarComoWhatsapp(texto: string): TrechoFormatado[] {
  const trechos: TrechoFormatado[] = [];
  const marca = /\*([^*\n]+)\*|_([^_\n]+)_/g;
  let inicio = 0;

  for (const achado of texto.matchAll(marca)) {
    const posicao = achado.index ?? 0;

    if (posicao > inicio) {
      trechos.push({ texto: texto.slice(inicio, posicao) });
    }

    trechos.push(
      achado[1] !== undefined
        ? { texto: achado[1], negrito: true }
        : { texto: achado[2], italico: true },
    );
    inicio = posicao + achado[0].length;
  }

  if (inicio < texto.length) {
    trechos.push({ texto: texto.slice(inicio) });
  }

  return trechos;
}
