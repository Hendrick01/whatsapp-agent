import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../lib/api';
import type { Unidade } from '../../types';
import { UnidadesCard } from './UnidadesCard';

vi.mock('../../lib/api', async (original) => ({
  ...(await original<typeof import('../../lib/api')>()),
  listarUnidades: vi.fn(),
  criarUnidade: vi.fn(),
  atualizarUnidade: vi.fn(),
}));

const centro: Unidade = {
  id: 'u1',
  nome: 'Centro',
  codigo: 'centro',
  endereco: 'Rua Augusta, 100',
  latitude: -23.55,
  longitude: -46.63,
  ativa: true,
  ordem: 0,
};

describe('UnidadesCard (Lote 5)', () => {
  beforeEach(() => {
    vi.mocked(api.listarUnidades).mockResolvedValue([centro]);
    vi.mocked(api.criarUnidade).mockResolvedValue(centro);
    vi.mocked(api.atualizarUnidade).mockResolvedValue(centro);
  });

  it('lista as unidades e avisa que com uma so nada muda', async () => {
    render(<UnidadesCard />);

    expect(await screen.findByText('Centro')).toBeInTheDocument();
    expect(screen.getByText('Rua Augusta, 100')).toBeInTheDocument();
    expect(screen.getByText(/Com menos de duas unidades ativas/)).toBeVisible();
    // Supervisao so ve: sem formulario nem botoes.
    expect(screen.queryByLabelText(/Nome/)).not.toBeInTheDocument();
    expect(screen.queryByText('Editar Centro')).not.toBeInTheDocument();
  });

  it('o admin cria com as coordenadas coladas do Google Maps', async () => {
    render(<UnidadesCard ehAdmin />);
    await screen.findByText('Centro');

    await userEvent.type(screen.getByLabelText(/Nome/), 'Zona Sul');
    await userEvent.type(screen.getByLabelText(/Código/), 'zona-sul');
    await userEvent.type(
      screen.getByLabelText(/Ponto no mapa/),
      '-23.65, -46.71',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Adicionar' }));

    await waitFor(() =>
      expect(api.criarUnidade).toHaveBeenCalledWith({
        nome: 'Zona Sul',
        codigo: 'zona-sul',
        endereco: null,
        latitude: -23.65,
        longitude: -46.71,
      }),
    );
  });

  it('coordenadas que nao sao numeros nao saem do painel', async () => {
    render(<UnidadesCard ehAdmin />);
    await screen.findByText('Centro');

    await userEvent.type(screen.getByLabelText(/Nome/), 'Zona Sul');
    await userEvent.type(screen.getByLabelText(/Código/), 'zona-sul');
    await userEvent.type(screen.getByLabelText(/Ponto no mapa/), 'Rua X, 10');
    await userEvent.click(screen.getByRole('button', { name: 'Adicionar' }));

    expect(screen.getByText(/Cole as coordenadas/)).toBeInTheDocument();
    expect(api.criarUnidade).not.toHaveBeenCalled();
  });

  it('edita trazendo os valores e desativa sem apagar', async () => {
    render(<UnidadesCard ehAdmin />);
    await userEvent.click(await screen.findByText('Editar Centro'));

    expect(screen.getByLabelText(/Ponto no mapa/)).toHaveValue(
      '-23.55, -46.63',
    );
    await userEvent.clear(screen.getByLabelText(/Endereço/));
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() =>
      expect(api.atualizarUnidade).toHaveBeenCalledWith('u1', {
        nome: 'Centro',
        codigo: 'centro',
        endereco: null,
        latitude: -23.55,
        longitude: -46.63,
      }),
    );

    await userEvent.click(screen.getByText('Desativar Centro'));
    await waitFor(() =>
      expect(api.atualizarUnidade).toHaveBeenCalledWith('u1', { ativa: false }),
    );
  });
});
