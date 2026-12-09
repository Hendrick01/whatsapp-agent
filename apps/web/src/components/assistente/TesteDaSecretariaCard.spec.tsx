import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../lib/api';
import type { ResultadoDoTeste } from '../../types';
import { TesteDaSecretariaCard } from './TesteDaSecretariaCard';

vi.mock('../../lib/api', async (original) => ({
  ...(await original<typeof import('../../lib/api')>()),
  testarSecretaria: vi.fn(),
}));

function resultado(parcial: Partial<ResultadoDoTeste> = {}): ResultadoDoTeste {
  return {
    resposta: 'Aceitamos Pix e cartão em até 3x.',
    conhecimentos: [
      { id: 'k1', tipo: 'POLITICA', titulo: 'Formas de pagamento' },
    ],
    sozinha: { sairia: false, motivo: 'Não é pergunta de fato fixo' },
    noFormato: true,
    duracaoMs: 1200,
    ...parcial,
  };
}

describe('TesteDaSecretariaCard (Lote 6)', () => {
  beforeEach(() => {
    vi.mocked(api.testarSecretaria).mockResolvedValue(resultado());
  });

  it('pergunta e mostra a resposta, o que ela usou e o que faria sozinha', async () => {
    render(<TesteDaSecretariaCard />);

    await userEvent.type(
      screen.getByLabelText('Pergunta de um cliente'),
      '  Parcelam no cartão? ',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Perguntar' }));

    expect(api.testarSecretaria).toHaveBeenCalledWith('Parcelam no cartão?');
    expect(
      await screen.findByText('Aceitamos Pix e cartão em até 3x.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Usou: Formas de pagamento (Regra da casa).'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/ficaria como sugestão: Não é pergunta de fato fixo/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Pergunta de um cliente')).toHaveValue('');
  });

  it('Enter pergunta; a mais nova fica em cima', async () => {
    vi.mocked(api.testarSecretaria)
      .mockResolvedValueOnce(
        resultado({
          resposta: 'Ficamos na Rua das Flores, 100.',
          conhecimentos: [],
          sozinha: { sairia: true, texto: 'Rua das Flores, 100.' },
        }),
      )
      .mockResolvedValueOnce(
        resultado({ resposta: 'Vou confirmar com a equipe.' }),
      );
    render(<TesteDaSecretariaCard />);

    const campo = screen.getByLabelText('Pergunta de um cliente');
    await userEvent.type(campo, 'Onde fica?{Enter}');
    expect(
      await screen.findByText(/sairia sozinha: “Rua das Flores, 100.”/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Nenhum conhecimento cadastrado tinha a ver/),
    ).toBeInTheDocument();

    await userEvent.type(campo, 'Tem estacionamento?{Enter}');
    await waitFor(() => expect(api.testarSecretaria).toHaveBeenCalledTimes(2));
    const respostas = await screen.findAllByText(/^(Vou confirmar|Ficamos)/);
    expect(respostas.map((r) => r.textContent)).toEqual([
      'Secretária: Vou confirmar com a equipe.',
      'Secretária: Ficamos na Rua das Flores, 100.',
    ]);
  });

  it('erro do servidor aparece no card', async () => {
    vi.mocked(api.testarSecretaria).mockRejectedValue(
      new api.ApiError(503, 'O servidor ainda não tem um modelo configurado'),
    );
    render(<TesteDaSecretariaCard />);

    await userEvent.type(
      screen.getByLabelText('Pergunta de um cliente'),
      'Oi?',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Perguntar' }));

    expect(
      await screen.findByText('O servidor ainda não tem um modelo configurado'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Pergunta de um cliente')).toHaveValue('Oi?');
  });
});
