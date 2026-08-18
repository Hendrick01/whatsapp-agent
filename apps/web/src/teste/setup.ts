import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

/**
 * Preparo comum dos testes do painel.
 *
 * O `cleanup` explicito evita que um teste veja o DOM do anterior — o
 * `getByText` acharia dois elementos e o erro apontaria para o lugar errado.
 */
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// jsdom nao implementa scrollIntoView, usado pelo historico para rolar ate a
// ultima mensagem.
Element.prototype.scrollIntoView = vi.fn();
