/**
 * Ensinamentos da secretária (Lote 6): como a equipe quer que ela atenda.
 * Todo ensinamento ativo vai ao modelo em toda mensagem, então são curtos e
 * há um teto de ativos; o que passar dele precisa ser desativado antes, para
 * nenhum ser deixado de fora sem aviso.
 */

export const ENSINAMENTO_MAXIMO = 300;
export const ENSINAMENTOS_ATIVOS = 20;
export const ENSINAMENTOS_POR_EMPRESA = 60;

export interface DadosDoEnsinamento {
  texto?: unknown;
  ativo?: unknown;
}

export function problemaNoEnsinamento(
  dados: DadosDoEnsinamento,
  novo: boolean,
): string | null {
  if (novo || dados.texto !== undefined) {
    if (typeof dados.texto !== 'string' || !dados.texto.trim()) {
      return 'Escreva o ensinamento';
    }
    if (dados.texto.trim().length > ENSINAMENTO_MAXIMO) {
      return `O ensinamento passou de ${ENSINAMENTO_MAXIMO} caracteres: divida em dois`;
    }
  }

  if (dados.ativo !== undefined && typeof dados.ativo !== 'boolean') {
    return 'Informe "ativo" como verdadeiro ou falso';
  }

  return null;
}

/**
 * Como os ensinamentos aparecem para o modelo. Vêm depois das regras fixas e
 * dizem que não as substituem: ensinamento não libera fechar venda nem
 * orientar sobre saúde.
 */
export function blocoDeEnsinamentos(textos: string[]): string[] {
  if (textos.length === 0) return [];

  return [
    'Como a equipe quer que você atenda (vale o que não contrariar as regras acima):',
    ...textos.map((texto) => `- ${texto.trim().replace(/\s+/g, ' ')}`),
    '',
  ];
}
