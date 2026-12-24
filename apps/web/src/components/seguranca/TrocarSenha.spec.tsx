import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api';
import { TrocarSenha } from './TrocarSenha';

const trocarSenha = vi.fn();

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ trocarSenha }),
}));

async function preencher(atual: string, nova: string, confirmacao = nova) {
  await userEvent.type(screen.getByLabelText(/Senha (atual|temporária)/), atual);
  await userEvent.type(screen.getByLabelText('Nova senha'), nova);
  await userEvent.type(screen.getByLabelText('Repita a nova senha'), confirmacao);
  await userEvent.click(screen.getByRole('button', { name: 'Trocar senha' }));
}

describe('TrocarSenha (Fase 14.5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    trocarSenha.mockResolvedValue(undefined);
  });

  it('troca a senha exigindo a atual', async () => {
    render(<TrocarSenha />);
    await preencher('senha-antiga', 'senha-nova-123');

    expect(trocarSenha).toHaveBeenCalledWith('senha-antiga', 'senha-nova-123');
    expect(
      await screen.findByText(/As outras sessões foram encerradas/),
    ).toBeInTheDocument();
  });

  it('recusa confirmação diferente antes de chamar o servidor', async () => {
    render(<TrocarSenha />);
    await preencher('senha-antiga', 'senha-nova-123', 'outra-coisa-123');

    expect(await screen.findByText(/não confere/)).toBeInTheDocument();
    expect(trocarSenha).not.toHaveBeenCalled();
  });

  it('recusa senha curta antes de chamar o servidor', async () => {
    render(<TrocarSenha />);
    await preencher('senha-antiga', 'curta');

    expect(await screen.findByText(/pelo menos 8 caracteres/)).toBeInTheDocument();
    expect(trocarSenha).not.toHaveBeenCalled();
  });

  it('no modo obrigatório explica de onde veio a senha', async () => {
    render(<TrocarSenha obrigatoria />);

    expect(
      screen.getByText(/definida por um administrador e vale só desta vez/),
    ).toBeInTheDocument();
    // O rótulo muda: quem chegou aqui não tem "senha atual", tem a temporária.
    expect(screen.getByLabelText('Senha temporária')).toBeInTheDocument();
  });

  it('mostra o erro do servidor quando a senha atual não confere', async () => {
    trocarSenha.mockRejectedValue(new ApiError(401, 'Senha atual incorreta'));

    render(<TrocarSenha />);
    await preencher('errada', 'senha-nova-123');

    expect(await screen.findByText('Senha atual incorreta')).toBeInTheDocument();
  });
});
