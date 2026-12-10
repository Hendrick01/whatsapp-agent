import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BotaoTema } from './BotaoTema';

/** Tema claro (Lote 13): o botao troca o tema e o navegador lembra. */
describe('BotaoTema', () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.tema;
    document.head.innerHTML =
      '<meta name="color-scheme" content="dark" />' +
      '<meta name="theme-color" content="#0b1220" />';
  });

  afterEach(() => {
    delete document.documentElement.dataset.tema;
    document.head.innerHTML = '';
  });

  const moldura = () =>
    document.querySelector('meta[name="theme-color"]')?.getAttribute('content');
  const esquema = () =>
    document.querySelector('meta[name="color-scheme"]')?.getAttribute('content');

  it('sem escolha, o painel segue escuro e o botao oferece o claro', () => {
    render(<BotaoTema />);

    expect(screen.getByRole('button', { name: 'Usar tema claro' })).toBeInTheDocument();
    expect(document.documentElement.dataset.tema).toBeUndefined();
  });

  it('um clique passa ao claro e guarda a escolha', () => {
    render(<BotaoTema />);

    fireEvent.click(screen.getByRole('button', { name: 'Usar tema claro' }));

    expect(document.documentElement.dataset.tema).toBe('claro');
    expect(localStorage.getItem('tema')).toBe('claro');
    expect(moldura()).toBe('#eef2f6');
    expect(esquema()).toBe('light');
    expect(screen.getByRole('button', { name: 'Usar tema escuro' })).toBeInTheDocument();
  });

  it('outro clique volta ao escuro de antes', () => {
    render(<BotaoTema />);

    fireEvent.click(screen.getByRole('button', { name: 'Usar tema claro' }));
    fireEvent.click(screen.getByRole('button', { name: 'Usar tema escuro' }));

    expect(document.documentElement.dataset.tema).toBeUndefined();
    expect(localStorage.getItem('tema')).toBe('escuro');
    expect(moldura()).toBe('#0b1220');
    expect(esquema()).toBe('dark');
  });

  it('abre no claro quando a pagina ja chegou clara (tema.js)', () => {
    document.documentElement.dataset.tema = 'claro';

    render(<BotaoTema />);

    expect(screen.getByRole('button', { name: 'Usar tema escuro' })).toBeInTheDocument();
  });

  it('sem armazenamento no navegador, a troca vale do mesmo jeito', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    render(<BotaoTema />);
    fireEvent.click(screen.getByRole('button', { name: 'Usar tema claro' }));

    expect(document.documentElement.dataset.tema).toBe('claro');
  });
});
