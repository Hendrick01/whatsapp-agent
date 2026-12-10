import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AntesDaTroca as Historico } from '../../types';

vi.mock('../../lib/api', async () => {
  const real = await vi.importActual<typeof import('../../lib/api')>(
    '../../lib/api',
  );

  return { ...real, obterAntesDaTroca: vi.fn() };
});

const api = await import('../../lib/api');
const { AntesDaTroca } = await import('./AntesDaTroca');

const historico = (extra: Partial<Historico> = {}): Historico => ({
  total: 2,
  origem: 'Kommo',
  mensagens: [
    {
      id: 'm1',
      doCliente: true,
      autor: null,
      texto: 'Oi, ainda tem horário?',
      enviadaEm: '2026-11-20T12:58:00.000Z',
    },
    {
      id: 'm2',
      doCliente: false,
      autor: 'Carla',
      texto: 'Tem sim! 14h?',
      enviadaEm: '2026-11-20T13:00:00.000Z',
    },
  ],
  ...extra,
});

describe('AntesDaTroca (Lote 10)', () => {
  beforeEach(() => {
    vi.mocked(api.obterAntesDaTroca).mockReset();
    vi.mocked(api.obterAntesDaTroca).mockResolvedValue(historico());
  });

  const mostrar = () =>
    render(
      <AntesDaTroca
        conversaId="conversa-1"
        resumo={{ mensagens: 2, origem: 'Kommo' }}
      />,
    );

  it('fica fechado e so carrega quando alguem abre', async () => {
    mostrar();

    expect(
      screen.getByRole('button', {
        name: 'Ver antes da troca · 2 mensagens de Kommo',
      }),
    ).toHaveAttribute('aria-expanded', 'false');
    expect(api.obterAntesDaTroca).not.toHaveBeenCalled();
  });

  it('mostra as mensagens, de que lado e quem respondeu', async () => {
    mostrar();
    await userEvent.click(screen.getByRole('button'));

    const lista = await screen.findByLabelText('Antes da troca');
    expect(api.obterAntesDaTroca).toHaveBeenCalledWith('conversa-1');
    expect(screen.getByText('Oi, ainda tem horário?').closest('.mensagem')).toHaveClass(
      'importada',
      'recebida',
    );
    expect(screen.getByText('Tem sim! 14h?').closest('.mensagem')).toHaveClass(
      'importada',
      'enviada',
    );
    expect(lista).toHaveTextContent('Carla');
    expect(lista).toHaveTextContent('nada disso foi enviado por aqui');
  });

  it('fechar e abrir de novo nao busca outra vez', async () => {
    mostrar();
    const botao = screen.getByRole('button');

    await userEvent.click(botao);
    await screen.findByText('Tem sim! 14h?');
    await userEvent.click(botao);
    expect(screen.queryByLabelText('Antes da troca')).not.toBeInTheDocument();
    await userEvent.click(botao);

    expect(await screen.findByText('Tem sim! 14h?')).toBeInTheDocument();
    expect(api.obterAntesDaTroca).toHaveBeenCalledTimes(1);
  });

  it('avisa quando so as mais recentes vieram', async () => {
    vi.mocked(api.obterAntesDaTroca).mockResolvedValue(
      historico({ total: 1200 }),
    );
    mostrar();
    await userEvent.click(screen.getByRole('button'));

    expect(
      await screen.findByText('Mostrando as 2 mais recentes de 1200.'),
    ).toBeInTheDocument();
  });

  it('mostra o erro quando nao carrega', async () => {
    vi.mocked(api.obterAntesDaTroca).mockRejectedValue(
      new Error('Conversa nao encontrada'),
    );
    mostrar();
    await userEvent.click(screen.getByRole('button'));

    expect(await screen.findByText('Conversa nao encontrada')).toBeInTheDocument();
  });

  it('uma mensagem so fica no singular', () => {
    render(
      <AntesDaTroca
        conversaId="conversa-1"
        resumo={{ mensagens: 1, origem: '' }}
      />,
    );

    expect(
      screen.getByRole('button', { name: 'Ver antes da troca · 1 mensagem' }),
    ).toBeInTheDocument();
  });
});
