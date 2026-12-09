import type { RespostaRapida } from '../../types';

/**
 * Sugestões do composer quando o atendente começa com "/" (Lote 2, item 7).
 *
 * Só abre enquanto o texto é um atalho sozinho ("/pi"), sem espaço nem
 * quebra de linha: quem escreve "/ isso mesmo" no meio de uma frase não quer a
 * lista. Primeiro os atalhos que começam com o digitado, depois os que só o
 * contêm.
 */
export const SUGESTOES_MAXIMAS = 8;

const normalizar = (texto: string): string =>
  texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function sugestoesDeAtalho(
  texto: string,
  respostas: RespostaRapida[],
): RespostaRapida[] {
  const casamento = /^\/(\S*)$/.exec(texto);

  if (!casamento) return [];

  const digitado = normalizar(casamento[1]);
  const comecam = respostas.filter((resposta) =>
    resposta.atalho.startsWith(digitado),
  );
  const contem = respostas.filter(
    (resposta) =>
      !resposta.atalho.startsWith(digitado) &&
      resposta.atalho.includes(digitado),
  );

  return [...comecam, ...contem].slice(0, SUGESTOES_MAXIMAS);
}
