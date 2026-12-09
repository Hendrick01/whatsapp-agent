import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../lib/api';
import type { Ensinamento } from '../../types';
import { EnsinamentosCard } from './EnsinamentosCard';

vi.mock('../../lib/api', async (original) => ({
  ...(await original<typeof import('../../lib/api')>()),
  listarEnsinamentos: vi.fn(),
  criarEnsinamento: vi.fn(),
  atualizarEnsinamento: vi.fn(),
  apagarEnsinamento: vi.fn(),
}));

const DESCONTO = 'Não ofereça desconto.';

function item(parcial: Partial<Ensinamento> = {}): Ensinamento {
  return {
    id: 'e1',
    texto: DESCONTO,
    ativo: true,
    atualizadoEm: '2026-12-09T12:00:00.000Z',
    ...parcial,
  };
}

describe('EnsinamentosCard (Lote 6)', () => {
  beforeEach(() => {
    vi.mocked(api.listarEnsinamentos).mockResolvedValue([]);
    vi.mocked(api.criarEnsinamento).mockResolvedValue(item());
    vi.mocked(api.atualizarEnsinamento).mockResolvedValue(item());
    vi.mocked(api.apagarEnsinamento).mockResolvedValue(undefined);
  });

  it('vazio mostra exemplos e ensina o primeiro', async () => {
    render(<EnsinamentosCard />);

    expect(await screen.findByText(/Nenhum ainda/)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Novo ensinamento'), DESCONTO);
    await userEvent.click(screen.getByRole('button', { name: 'Ensinar' }));

    await waitFor(() =>
      expect(api.criarEnsinamento).toHaveBeenCalledWith({ texto: DESCONTO }),
    );
    expect(screen.getByLabelText('Novo ensinamento')).toHaveValue('');
  });

  it('conta os ativos, edita, desativa e apaga com confirmacao', async () => {
    vi.mocked(api.listarEnsinamentos).mockResolvedValue([
      item(),
      item({ id: 'e2', texto: 'Chame pelo nome.', ativo: false }),
    ]);
    render(<EnsinamentosCard />);

    expect(await screen.findByText('1 de 20 ativos.')).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: `Editar: ${DESCONTO}` }),
    );
    const campo = screen.getByLabelText('Editar ensinamento');
    await userEvent.clear(campo);
    await userEvent.type(campo, 'Nunca ofereça desconto.');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() =>
      expect(api.atualizarEnsinamento).toHaveBeenCalledWith('e1', {
        texto: 'Nunca ofereça desconto.',
      }),
    );

    await userEvent.click(
      screen.getByRole('button', { name: 'Ativar: Chame pelo nome.' }),
    );
    await waitFor(() =>
      expect(api.atualizarEnsinamento).toHaveBeenLastCalledWith('e2', {
        ativo: true,
      }),
    );

    await userEvent.click(
      screen.getByRole('button', { name: `Apagar: ${DESCONTO}` }),
    );
    expect(api.apagarEnsinamento).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole('button', { name: `Confirmar: apagar ${DESCONTO}` }),
    );
    await waitFor(() =>
      expect(api.apagarEnsinamento).toHaveBeenCalledWith('e1'),
    );
  });

  it('o teto de ativos vem da API como erro legivel', async () => {
    vi.mocked(api.criarEnsinamento).mockRejectedValue(
      new api.ApiError(400, 'Até 20 ensinamentos ativos: desative um antes'),
    );
    render(<EnsinamentosCard />);

    await userEvent.type(await screen.findByLabelText('Novo ensinamento'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Ensinar' }));

    expect(
      await screen.findByText('Até 20 ensinamentos ativos: desative um antes'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Novo ensinamento')).toHaveValue('x');
  });
});
