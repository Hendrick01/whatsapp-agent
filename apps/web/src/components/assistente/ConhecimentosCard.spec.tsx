import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../lib/api';
import type { Conhecimento } from '../../types';
import {
  CONHECIMENTOS_ALTERADOS,
  ConhecimentosCard,
  lerPalavrasChave,
} from './ConhecimentosCard';

vi.mock('../../lib/api', async (original) => ({
  ...(await original<typeof import('../../lib/api')>()),
  listarConhecimentos: vi.fn(),
  criarConhecimento: vi.fn(),
  atualizarConhecimento: vi.fn(),
  apagarConhecimento: vi.fn(),
}));

function item(parcial: Partial<Conhecimento> = {}): Conhecimento {
  return {
    id: 'c1',
    tipo: 'POLITICA',
    titulo: 'Prazo de entrega',
    conteudo: 'Entregamos em até 2 dias úteis.',
    palavrasChave: ['frete', 'envio'],
    ativo: true,
    respondeSozinha: false,
    origem: 'MANUAL',
    atualizadoEm: '2026-12-09T12:00:00.000Z',
    ...parcial,
  };
}

describe('ConhecimentosCard (Lote 6)', () => {
  beforeEach(() => {
    vi.mocked(api.listarConhecimentos).mockResolvedValue([]);
    vi.mocked(api.criarConhecimento).mockResolvedValue(item());
    vi.mocked(api.atualizarConhecimento).mockResolvedValue(item());
    vi.mocked(api.apagarConhecimento).mockResolvedValue(undefined);
  });

  it('comeca vazia e ensina o primeiro conhecimento', async () => {
    render(<ConhecimentosCard />);

    expect(await screen.findByText(/Nada ainda/)).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText('Tipo'), 'POLITICA');
    await userEvent.type(screen.getByLabelText('Título'), 'Prazo de entrega');
    await userEvent.type(
      screen.getByLabelText('O que a secretária pode dizer'),
      'Entregamos em até 2 dias úteis.',
    );
    await userEvent.type(
      screen.getByLabelText(/Outras palavras/),
      'frete, envio, ',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Adicionar' }));

    await waitFor(() =>
      expect(api.criarConhecimento).toHaveBeenCalledWith({
        tipo: 'POLITICA',
        titulo: 'Prazo de entrega',
        conteudo: 'Entregamos em até 2 dias úteis.',
        palavrasChave: ['frete', 'envio'],
        respondeSozinha: false,
      }),
    );
    expect(api.listarConhecimentos).toHaveBeenCalledTimes(2);
  });

  it('pergunta frequente pede pergunta e resposta', async () => {
    render(<ConhecimentosCard />);

    expect(await screen.findByLabelText('Pergunta')).toBeInTheDocument();
    expect(screen.getByLabelText('Resposta')).toBeInTheDocument();
  });

  it('edita, desativa e apaga com confirmacao', async () => {
    vi.mocked(api.listarConhecimentos).mockResolvedValue([item()]);
    render(<ConhecimentosCard />);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Editar Prazo de entrega' }),
    );
    expect(screen.getByLabelText(/Outras palavras/)).toHaveValue(
      'frete, envio',
    );
    await userEvent.type(
      screen.getByLabelText('O que a secretária pode dizer'),
      ' Frete grátis acima de R$ 200.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() =>
      expect(api.atualizarConhecimento).toHaveBeenCalledWith('c1', {
        tipo: 'POLITICA',
        titulo: 'Prazo de entrega',
        conteudo:
          'Entregamos em até 2 dias úteis. Frete grátis acima de R$ 200.',
        palavrasChave: ['frete', 'envio'],
        respondeSozinha: false,
      }),
    );

    await userEvent.click(
      screen.getByRole('button', { name: 'Desativar Prazo de entrega' }),
    );
    await waitFor(() =>
      expect(api.atualizarConhecimento).toHaveBeenLastCalledWith('c1', {
        ativo: false,
      }),
    );

    await userEvent.click(
      screen.getByRole('button', { name: 'Apagar Prazo de entrega' }),
    );
    expect(api.apagarConhecimento).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Confirmar: apagar Prazo de entrega',
      }),
    );
    await waitFor(() =>
      expect(api.apagarConhecimento).toHaveBeenCalledWith('c1'),
    );
  });

  it('libera para responder sozinha, so com texto curto (Lote 6)', async () => {
    vi.mocked(api.listarConhecimentos).mockResolvedValue([
      item({ respondeSozinha: true }),
    ]);
    render(<ConhecimentosCard />);

    expect(await screen.findByText('responde sozinha')).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: 'Editar Prazo de entrega' }),
    );
    const marca = screen.getByLabelText(/Pode responder sozinha/);
    expect(marca).toBeChecked();

    const texto = screen.getByLabelText('O que a secretária pode dizer');
    await userEvent.clear(texto);
    await userEvent.click(texto);
    await userEvent.paste('x'.repeat(601));
    expect(screen.getByText(/vai até 600 caracteres/)).toBeInTheDocument();
    const salvar = screen.getByRole('button', { name: 'Salvar' });
    expect(salvar).toBeDisabled();

    await userEvent.click(marca);
    expect(salvar).toBeEnabled();
    await userEvent.click(salvar);
    await waitFor(() =>
      expect(api.atualizarConhecimento).toHaveBeenCalledWith(
        'c1',
        expect.objectContaining({ respondeSozinha: false }),
      ),
    );
  });

  it('procura sem acento no titulo, no texto e nas palavras-chave', async () => {
    vi.mocked(api.listarConhecimentos).mockResolvedValue([
      item(),
      item({
        id: 'c2',
        tipo: 'PRODUTO',
        titulo: 'Vestido floral',
        conteudo: 'R$ 189, do P ao GG.',
        palavrasChave: [],
        ativo: false,
      }),
    ]);
    render(<ConhecimentosCard />);

    expect(await screen.findByText('1 ativos de 2.')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Procurar'), 'FRETE');
    expect(screen.getByText('Prazo de entrega')).toBeInTheDocument();
    expect(screen.queryByText('Vestido floral')).not.toBeInTheDocument();

    await userEvent.clear(screen.getByLabelText('Procurar'));
    await userEvent.type(screen.getByLabelText('Procurar'), 'pão');
    expect(screen.getByText('Nada com “pão”.')).toBeInTheDocument();
  });

  it('erro da API aparece no card', async () => {
    vi.mocked(api.criarConhecimento).mockRejectedValue(
      new api.ApiError(400, 'O título passou de 80 caracteres'),
    );
    render(<ConhecimentosCard />);

    await userEvent.type(await screen.findByLabelText('Pergunta'), 'x');
    await userEvent.type(screen.getByLabelText('Resposta'), 'y');
    await userEvent.click(screen.getByRole('button', { name: 'Adicionar' }));

    expect(
      await screen.findByText('O título passou de 80 caracteres'),
    ).toBeInTheDocument();
  });

  it('mostra o que veio da correcao e recarrega quando algo e ensinado', async () => {
    vi.mocked(api.listarConhecimentos).mockResolvedValue([
      item({ origem: 'CORRECAO' }),
    ]);
    render(<ConhecimentosCard />);

    expect(await screen.findByText('ensinado na correção')).toBeInTheDocument();
    expect(api.listarConhecimentos).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event(CONHECIMENTOS_ALTERADOS));
    await waitFor(() =>
      expect(api.listarConhecimentos).toHaveBeenCalledTimes(2),
    );
  });

  it('lerPalavrasChave separa por virgula e tira vazias', () => {
    expect(lerPalavrasChave(' cartão, ,pix ,')).toEqual(['cartão', 'pix']);
  });
});
