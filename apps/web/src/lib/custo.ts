/**
 * Formato do custo da Meta, igual no painel da empresa (Lote 1) e no uso por
 * empresa da Plataforma (Lote 9).
 */

const CATEGORIAS: Record<string, string> = {
  marketing: 'Marketing',
  utility: 'Utilidade',
  authentication: 'Autenticação',
  service: 'Atendimento',
};

/** Nome da categoria da Meta em português; a desconhecida sai como veio. */
export const rotuloDaCategoria = (categoria: string): string =>
  CATEGORIAS[categoria] ?? categoria;

export const moeda = (valor: number): string =>
  valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Preço unitário com as três casas que a tabela da Meta usa. */
export const precoPorMensagem = (valor: number): string =>
  valor.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 3,
  });
