import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UsuarioPublico } from '../types';
import { UsuariosCard } from './UsuariosCard';

vi.mock('../lib/api', async () => {
  const real = await vi.importActual<typeof import('../lib/api')>('../lib/api');

  return { ...real, apiFetch: vi.fn(), resetarSenhaDeUsuario: vi.fn() };
});

const api = await import('../lib/api');

function usuario(parcial: Partial<UsuarioPublico> = {}): UsuarioPublico {
  return {
    id: 'usuario-1',
    nome: 'Ana Atendente',
    email: 'ana@clinica.local',
    papel: 'ATENDENTE',
    ativo: true,
    clinicaId: 'clinica-1',
    doisFatoresAtivo: false,
    precisa2fa: false,
    deveTrocarSenha: false,
    ...parcial,
  };
}

describe('UsuariosCard — reset de senha (Fase 14.5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.apiFetch).mockResolvedValue([usuario()]);
    vi.mocked(api.resetarSenhaDeUsuario).mockResolvedValue({
      senhaTemporaria: 'senha-temp-1',
    });
  });

  it('só o admin vê o botão de resetar', async () => {
    render(<UsuariosCard />);

    await screen.findByText(/Ana Atendente/);
    expect(
      screen.queryByRole('button', { name: 'Resetar senha' }),
    ).not.toBeInTheDocument();
  });

  it('mostra a senha temporária uma única vez', async () => {
    render(<UsuariosCard ehAdmin />);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Resetar senha' }),
    );

    expect(await screen.findByText('senha-temp-1')).toBeInTheDocument();
    expect(api.resetarSenhaDeUsuario).toHaveBeenCalledWith('usuario-1');

    await userEvent.click(screen.getByRole('button', { name: 'Já anotei' }));
    await waitFor(() =>
      expect(screen.queryByText('senha-temp-1')).not.toBeInTheDocument(),
    );
  });

  it('marca quem está com senha temporária pendente', async () => {
    vi.mocked(api.apiFetch).mockResolvedValue([
      usuario({ deveTrocarSenha: true }),
    ]);

    render(<UsuariosCard ehAdmin />);

    expect(await screen.findByText('senha temporária')).toBeInTheDocument();
  });

  it('usuário desativado não oferece reset', async () => {
    vi.mocked(api.apiFetch).mockResolvedValue([usuario({ ativo: false })]);

    render(<UsuariosCard ehAdmin />);

    await screen.findByText(/Ana Atendente/);
    expect(
      screen.queryByRole('button', { name: 'Resetar senha' }),
    ).not.toBeInTheDocument();
  });

  it('mostra o erro quando o servidor recusa', async () => {
    vi.mocked(api.resetarSenhaDeUsuario).mockRejectedValue(
      new api.ApiError(403, 'Use a troca de senha para alterar a sua propria'),
    );

    render(<UsuariosCard ehAdmin />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Resetar senha' }),
    );

    expect(
      await screen.findByText(/Use a troca de senha/),
    ).toBeInTheDocument();
  });
});
