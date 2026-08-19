import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Seguranca } from './Seguranca';

vi.mock('../../lib/api', async () => {
  const real = await vi.importActual<typeof import('../../lib/api')>(
    '../../lib/api',
  );

  return {
    ...real,
    situacaoDoSegundoFator: vi.fn(),
    iniciarSegundoFator: vi.fn(),
    ativarSegundoFator: vi.fn(),
    desativarSegundoFator: vi.fn(),
    renovarCodigosDeRecuperacao: vi.fn(),
  };
});

const recarregarPerfil = vi.fn();

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ recarregarPerfil }),
}));

const api = await import('../../lib/api');

describe('Seguranca (2FA da ETP15)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.situacaoDoSegundoFator).mockResolvedValue({
      ativo: false,
      obrigatorio: true,
      codigosRestantes: 0,
    });
  });

  it('mostra o estado desativado e o convite para ativar', async () => {
    render(<Seguranca />);

    expect(await screen.findByText('Desativada')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Ativar com aplicativo/ }),
    ).toBeInTheDocument();
  });

  it('avisa quando o perfil exige o segundo fator', async () => {
    render(<Seguranca bloqueante />);

    expect(
      await screen.findByText(/exige verificação em duas etapas/),
    ).toBeInTheDocument();
  });

  it('mostra o QR e a chave manual ao iniciar o cadastro', async () => {
    vi.mocked(api.iniciarSegundoFator).mockResolvedValue({
      segredo: 'ABCD2345EFGH',
      uri: 'otpauth://totp/x',
      qrCode: 'data:image/png;base64,zzz',
    });
    render(<Seguranca />);

    await userEvent.click(
      await screen.findByRole('button', { name: /Ativar com aplicativo/ }),
    );

    expect(
      await screen.findByAltText(/QR code da verificação/),
    ).toHaveAttribute('src', 'data:image/png;base64,zzz');
    // Quem nao consegue ler o QR precisa da chave escrita.
    expect(screen.getByText('ABCD2345EFGH')).toBeInTheDocument();
  });

  it('ativa com o codigo e exibe os codigos de recuperacao uma unica vez', async () => {
    vi.mocked(api.iniciarSegundoFator).mockResolvedValue({
      segredo: 'ABCD2345EFGH',
      uri: 'otpauth://totp/x',
      qrCode: 'data:image/png;base64,zzz',
    });
    vi.mocked(api.ativarSegundoFator).mockResolvedValue({
      codigosDeRecuperacao: ['AAAA-1111', 'BBBB-2222'],
    });
    vi.mocked(api.situacaoDoSegundoFator)
      .mockResolvedValueOnce({ ativo: false, obrigatorio: true, codigosRestantes: 0 })
      .mockResolvedValue({ ativo: true, obrigatorio: true, codigosRestantes: 2 });

    render(<Seguranca />);

    await userEvent.click(
      await screen.findByRole('button', { name: /Ativar com aplicativo/ }),
    );
    await userEvent.type(
      await screen.findByLabelText('Código do aplicativo'),
      '123456',
    );
    await userEvent.click(screen.getByRole('button', { name: /Confirmar e ativar/ }));

    expect(api.ativarSegundoFator).toHaveBeenCalledWith('123456');
    expect(await screen.findByText('AAAA-1111')).toBeInTheDocument();
    expect(screen.getByText('BBBB-2222')).toBeInTheDocument();
    // Recarregar o perfil e o que libera o painel de quem estava bloqueado.
    await waitFor(() => expect(recarregarPerfil).toHaveBeenCalled());
  });

  it('mostra o erro do servidor quando o codigo nao confere', async () => {
    vi.mocked(api.iniciarSegundoFator).mockResolvedValue({
      segredo: 'ABCD2345EFGH',
      uri: 'otpauth://totp/x',
      qrCode: 'data:image/png;base64,zzz',
    });
    vi.mocked(api.ativarSegundoFator).mockRejectedValue(
      new api.ApiError(401, 'Codigo invalido'),
    );

    render(<Seguranca />);

    await userEvent.click(
      await screen.findByRole('button', { name: /Ativar com aplicativo/ }),
    );
    await userEvent.type(
      await screen.findByLabelText('Código do aplicativo'),
      '000000',
    );
    await userEvent.click(screen.getByRole('button', { name: /Confirmar e ativar/ }));

    expect(await screen.findByText('Codigo invalido')).toBeInTheDocument();
  });

  it('desativar exige a senha digitada', async () => {
    vi.mocked(api.situacaoDoSegundoFator).mockResolvedValue({
      ativo: true,
      obrigatorio: true,
      codigosRestantes: 7,
    });

    render(<Seguranca />);

    const botao = await screen.findByRole('button', {
      name: /Desativar verificação/,
    });
    expect(botao).toBeDisabled();

    await userEvent.type(screen.getByLabelText(/Senha/), 'senha-do-admin');
    expect(botao).toBeEnabled();

    await userEvent.click(botao);
    expect(api.desativarSegundoFator).toHaveBeenCalledWith('senha-do-admin');
  });

  it('mostra quantos codigos de recuperacao sobraram', async () => {
    vi.mocked(api.situacaoDoSegundoFator).mockResolvedValue({
      ativo: true,
      obrigatorio: true,
      codigosRestantes: 3,
    });

    render(<Seguranca />);

    expect(await screen.findByText(/3 código\(s\)/)).toBeInTheDocument();
  });
});
