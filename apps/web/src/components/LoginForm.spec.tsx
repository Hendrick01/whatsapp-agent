import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api';
import { LoginForm } from './LoginForm';

const entrar = vi.fn();
const concluirSegundoFator = vi.fn();

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ entrar, concluirSegundoFator }),
}));

async function preencherLogin() {
  await userEvent.type(screen.getByLabelText('E-mail'), 'admin@clinica.local');
  await userEvent.type(screen.getByLabelText('Senha'), 'admin12345');
  await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
}

describe('LoginForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    entrar.mockResolvedValue(null);
  });

  it('entra direto quando nao ha segundo fator', async () => {
    render(<LoginForm />);
    await preencherLogin();

    expect(entrar).toHaveBeenCalledWith('admin@clinica.local', 'admin12345');
    expect(screen.queryByText('Verificação em duas etapas')).not.toBeInTheDocument();
  });

  it('pede o codigo quando o servidor devolve desafio (ETP15)', async () => {
    entrar.mockResolvedValue({ desafio: 'desafio-token', expiraEmSegundos: 300 });

    render(<LoginForm />);
    await preencherLogin();

    expect(
      await screen.findByText('Verificação em duas etapas'),
    ).toBeInTheDocument();
    // A senha nao fica mais na tela: quem vale a partir daqui e o desafio.
    expect(screen.queryByLabelText('Senha')).not.toBeInTheDocument();
  });

  it('conclui o login com o codigo do aplicativo', async () => {
    entrar.mockResolvedValue({ desafio: 'desafio-token', expiraEmSegundos: 300 });

    render(<LoginForm />);
    await preencherLogin();
    await userEvent.type(await screen.findByLabelText('Código'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));

    expect(concluirSegundoFator).toHaveBeenCalledWith('desafio-token', '123456');
  });

  it('aceita codigo de recuperacao, que tem letras e hifen', async () => {
    entrar.mockResolvedValue({ desafio: 'desafio-token', expiraEmSegundos: 300 });

    render(<LoginForm />);
    await preencherLogin();

    const campo = await screen.findByLabelText('Código');
    // `number` esconderia a saida de quem perdeu o celular.
    expect(campo).toHaveAttribute('type', 'text');

    await userEvent.type(campo, 'ABCD-2345');
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));

    expect(concluirSegundoFator).toHaveBeenCalledWith('desafio-token', 'ABCD-2345');
  });

  it('limpa o codigo errado e mostra a mensagem do servidor', async () => {
    entrar.mockResolvedValue({ desafio: 'desafio-token', expiraEmSegundos: 300 });
    concluirSegundoFator.mockRejectedValue(new ApiError(401, 'Codigo invalido'));

    render(<LoginForm />);
    await preencherLogin();
    await userEvent.type(await screen.findByLabelText('Código'), '000000');
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));

    expect(await screen.findByText('Codigo invalido')).toBeInTheDocument();
    expect(screen.getByLabelText('Código')).toHaveValue('');
  });

  it('voltar desiste do desafio e devolve o formulario de senha', async () => {
    entrar.mockResolvedValue({ desafio: 'desafio-token', expiraEmSegundos: 300 });

    render(<LoginForm />);
    await preencherLogin();
    await userEvent.click(await screen.findByRole('button', { name: 'Voltar' }));

    expect(screen.getByLabelText('Senha')).toBeInTheDocument();
  });

  it('mostra o erro de credencial invalida', async () => {
    entrar.mockRejectedValue(new ApiError(401, 'E-mail ou senha invalidos'));

    render(<LoginForm />);
    await preencherLogin();

    expect(
      await screen.findByText('E-mail ou senha invalidos'),
    ).toBeInTheDocument();
  });

  it('mostra o bloqueio por tentativas com o tempo de espera (Fase 14.5)', async () => {
    entrar.mockRejectedValue(
      new ApiError(429, 'Muitas tentativas de login. Tente novamente em 15 minutos.'),
    );

    render(<LoginForm />);
    await preencherLogin();

    // Sem o tempo na tela, quem foi barrado fica tentando de novo achando que
    // errou a senha.
    expect(await screen.findByText(/em 15 minutos/)).toBeInTheDocument();
    // E o formulario continua utilizavel: o bloqueio e do servidor, com prazo.
    expect(screen.getByRole('button', { name: 'Entrar' })).toBeEnabled();
  });
});
