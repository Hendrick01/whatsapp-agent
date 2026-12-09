import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../lib/api';
import { RespostasRapidasCard } from './RespostasRapidasCard';

vi.mock('../../lib/api', async (original) => ({
  ...(await original<typeof import('../../lib/api')>()),
  listarRespostasRapidas: vi.fn(),
  criarRespostaRapida: vi.fn(),
  atualizarRespostaRapida: vi.fn(),
  removerRespostaRapida: vi.fn(),
}));

const pix = {
  id: 'r1',
  atalho: 'pix',
  texto: 'Chave pix: CNPJ 12.345.678/0001-90',
  atualizadoEm: '2026-12-01T12:00:00.000Z',
};

describe('RespostasRapidasCard (Lote 2)', () => {
  beforeEach(() => {
    vi.mocked(api.listarRespostasRapidas).mockResolvedValue([pix]);
    vi.mocked(api.criarRespostaRapida).mockResolvedValue(pix);
    vi.mocked(api.atualizarRespostaRapida).mockResolvedValue(pix);
    vi.mocked(api.removerRespostaRapida).mockResolvedValue(undefined);
  });

  it('lista as respostas com o atalho', async () => {
    render(<RespostasRapidasCard />);

    expect(await screen.findByText('/pix')).toBeInTheDocument();
    expect(screen.getByText(pix.texto)).toBeInTheDocument();
  });

  it('cria uma resposta nova', async () => {
    render(<RespostasRapidasCard />);
    await screen.findByText('/pix');

    await userEvent.type(screen.getByLabelText('Atalho'), 'endereco');
    await userEvent.type(screen.getByLabelText('Texto'), 'Rua das Flores, 100');
    await userEvent.click(screen.getByRole('button', { name: 'Adicionar' }));

    await waitFor(() =>
      expect(api.criarRespostaRapida).toHaveBeenCalledWith({
        atalho: 'endereco',
        texto: 'Rua das Flores, 100',
      }),
    );
  });

  it('edita a resposta escolhida', async () => {
    render(<RespostasRapidasCard />);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Editar /pix' }),
    );
    const campo = screen.getByLabelText('Texto');
    await userEvent.clear(campo);
    await userEvent.type(campo, 'Pix novo');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() =>
      expect(api.atualizarRespostaRapida).toHaveBeenCalledWith('r1', {
        atalho: 'pix',
        texto: 'Pix novo',
      }),
    );
  });

  it('remove e mostra o erro do servidor quando falha', async () => {
    vi.mocked(api.removerRespostaRapida).mockRejectedValue(
      new api.ApiError(404, 'Resposta rápida não encontrada'),
    );
    render(<RespostasRapidasCard />);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Remover /pix' }),
    );

    expect(
      await screen.findByText('Resposta rápida não encontrada'),
    ).toBeInTheDocument();
  });
});
