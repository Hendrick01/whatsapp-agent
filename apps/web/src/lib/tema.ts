/**
 * Tema do painel (Lote 13): escuro, o de sempre, ou claro, por escolha de
 * cada pessoa. A escolha fica no navegador dela, nao na conta: quem atende no
 * celular de dia e no computador a noite pode querer um em cada aparelho.
 *
 * O CSS so olha o atributo `data-tema` do <html>; sem ele vale o escuro.
 * public/tema.js aplica a escolha guardada antes da primeira pintura (a CSP
 * de producao nao deixa script inline); daqui em diante quem troca e o botao.
 */

export type Tema = 'escuro' | 'claro';

export const CHAVE_DO_TEMA = 'tema';

/** Cor da moldura do navegador no celular; a do claro se repete em tema.js. */
export const COR_DA_MOLDURA: Record<Tema, string> = {
  escuro: '#0b1220',
  claro: '#eef2f6',
};

export function temaAtual(): Tema {
  return document.documentElement.dataset.tema === 'claro' ? 'claro' : 'escuro';
}

export function aplicarTema(tema: Tema): void {
  const raiz = document.documentElement;

  if (tema === 'claro') {
    raiz.dataset.tema = 'claro';
  } else {
    delete raiz.dataset.tema;
  }

  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', COR_DA_MOLDURA[tema]);
  document
    .querySelector('meta[name="color-scheme"]')
    ?.setAttribute('content', tema === 'claro' ? 'light' : 'dark');

  try {
    localStorage.setItem(CHAVE_DO_TEMA, tema);
  } catch {
    // Navegador sem armazenamento (modo privado antigo): a troca vale ate
    // recarregar a pagina, que e o melhor possivel.
  }
}
