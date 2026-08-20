/**
 * Placeholders de um template da Meta (ETP2), em funcoes puras.
 *
 * Um template aprovado e um texto com buracos numerados — `{{1}}`, `{{2}}`... —
 * e o envio manda um array de valores na ordem. A Meta nao confere se o valor
 * bate com o buraco: mandar dois valores para um template de tres nao da erro
 * de validacao amigavel, da erro de envio (ou pior, entrega torto). E trocar a
 * ordem manda o nome do paciente para o campo da data.
 *
 * Por isso a contagem vive aqui, num lugar so, e e usada nos dois caminhos que
 * a Fase 14.5 abriu: ao salvar o texto do template e ao enviar um pela mao do
 * atendente.
 */

const PLACEHOLDER = /\{\{(\d+)\}\}/g;

/** Indices usados no texto, em ordem crescente e sem repeticao. */
export function indicesDoTexto(texto: string): number[] {
  const encontrados = new Set<number>();

  for (const [, indice] of texto.matchAll(PLACEHOLDER)) {
    encontrados.add(Number(indice));
  }

  return [...encontrados].sort((a, b) => a - b);
}

/** Quantos valores o envio precisa mandar. */
export function quantidadeDeParametros(texto: string): number {
  return indicesDoTexto(texto).length;
}

/**
 * Motivo pelo qual o texto nao serve, ou `null` quando esta bom.
 *
 * A Meta exige numeracao comecando em 1 e sem furos: um texto com `{{1}}` e
 * `{{3}}` e recusado no cadastro do template, e descobrir isso so la e uma ida
 * e volta de dias com a aprovacao.
 */
export function problemaNaNumeracao(texto: string): string | null {
  const indices = indicesDoTexto(texto);

  if (indices.length === 0) {
    return null;
  }

  const esperado = indices.map((_, posicao) => posicao + 1);

  if (indices.join(',') !== esperado.join(',')) {
    return `Os placeholders precisam ser numerados de {{1}} a {{${indices.length}}}, sem pular nem repetir (o texto tem ${indices
      .map((indice) => `{{${indice}}}`)
      .join(', ')})`;
  }

  return null;
}

/**
 * Quantos valores cada template das automacoes da ETP14 recebe.
 *
 * Existe para o painel recusar um texto que nao case com o que a automacao vai
 * mandar. Sem essa checagem, editar o texto de `lembrete_consulta` para dois
 * buracos so apareceria como falha de envio na vespera da consulta de alguem —
 * e a automacao nao tem como avisar ninguem a tempo.
 *
 * Os construtores dos valores estao em `automacoes/regras.ts` (`parametros`);
 * mudar um dos dois sem o outro e o erro que este mapa existe para pegar.
 */
export const PARAMETROS_DAS_AUTOMACOES: Record<string, number> = {
  lembrete_consulta: 3,
  retorno_falta: 2,
  pesquisa_satisfacao: 2,
};

/**
 * Templates que as automacoes chamam pelo nome. Renomear ou apagar um deles
 * desliga a regra silenciosamente, entao o modulo protege os tres.
 */
export const TEMPLATES_DAS_AUTOMACOES = Object.keys(PARAMETROS_DAS_AUTOMACOES);

/** Substitui os buracos pelos valores, para a previa do painel. */
export function preencher(texto: string, valores: string[]): string {
  return texto.replace(PLACEHOLDER, (original, indice: string) => {
    const valor = valores[Number(indice) - 1];

    return valor === undefined || valor === '' ? original : valor;
  });
}
