import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { DetalheDaConversa } from '../../types';
import { DadosDoCliente } from './DadosDoCliente';

const detalhe: DetalheDaConversa = {
  conversaId: 'conversa-1',
  status: 'EM_ATENDIMENTO',
  etapaBot: 'CONCLUIDA',
  atendenteId: 'usuario-1',
  assumidaEm: null,
  dentroDaJanela: true,
  cliente: {
    id: 'cliente-1',
    nome: 'Marina Alves',
    telefone: '5511970000101',
    email: null,
    idade: 38,
    cidade: 'Santo André',
    origem: 'Facebook',
    campanha: 'Implante agosto',
    tratamento: 'Implante',
    statusFunil: 'ORCAMENTO',
    observacoes: 'Prefere manhã',
    criadoEm: '2026-08-10T12:00:00.000Z',
  },
  dentista: { id: 'd1', nome: 'Dra. Silva', especialidade: 'Implantes' },
};

describe('DadosDoCliente', () => {
  it('mostra o que a ETP6 pede na coluna da direita', () => {
    render(<DadosDoCliente detalhe={detalhe} aoSalvar={vi.fn()} />);

    expect(screen.getByText('5511970000101')).toBeInTheDocument();
    expect(screen.getByText('Facebook · Implante agosto')).toBeInTheDocument();
    expect(screen.getByText('Dra. Silva · Implantes')).toBeInTheDocument();
    expect(screen.getByText('Orçamento')).toBeInTheDocument();
    expect(screen.getByLabelText('Nome')).toHaveValue('Marina Alves');
    expect(screen.getByLabelText('Observações')).toHaveValue('Prefere manhã');
  });

  it('mostra travessao no lugar de campo vazio', () => {
    render(
      <DadosDoCliente
        detalhe={{
          ...detalhe,
          cliente: { ...detalhe.cliente, idade: null, tratamento: null },
          dentista: null,
        }}
        aoSalvar={vi.fn()}
      />,
    );

    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(3);
  });

  it('so habilita salvar depois de alterar algo', async () => {
    const aoSalvar = vi.fn().mockResolvedValue(undefined);
    render(<DadosDoCliente detalhe={detalhe} aoSalvar={aoSalvar} />);

    const botao = screen.getByRole('button', { name: 'Salvar' });
    expect(botao).toBeDisabled();

    await userEvent.type(screen.getByLabelText('Observações'), ' e sábado');
    expect(botao).toBeEnabled();

    await userEvent.click(botao);

    expect(aoSalvar).toHaveBeenCalledWith({
      nome: 'Marina Alves',
      cidade: 'Santo André',
      observacoes: 'Prefere manhã e sábado',
    });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Salvo' })).toBeInTheDocument(),
    );
  });

  it('deixa a cidade editavel, que e o que alimenta o mapa da ETP12', async () => {
    const aoSalvar = vi.fn().mockResolvedValue(undefined);

    render(
      <DadosDoCliente
        detalhe={{
          ...detalhe,
          cliente: { ...detalhe.cliente, cidade: null },
        }}
        aoSalvar={aoSalvar}
      />,
    );

    const campo = screen.getByLabelText('Cidade');
    expect(campo).toHaveValue('');
    expect(campo).toHaveAttribute('placeholder', 'Estimada pelo DDD quando vazia');

    await userEvent.type(campo, 'Osasco');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() =>
      expect(aoSalvar).toHaveBeenCalledWith(
        expect.objectContaining({ cidade: 'Osasco' }),
      ),
    );
  });

  it('troca de conversa recarrega os campos', () => {
    const { rerender } = render(
      <DadosDoCliente detalhe={detalhe} aoSalvar={vi.fn()} />,
    );

    rerender(
      <DadosDoCliente
        detalhe={{
          ...detalhe,
          conversaId: 'conversa-2',
          cliente: { ...detalhe.cliente, nome: 'Rafael Lima', observacoes: null },
        }}
        aoSalvar={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Nome')).toHaveValue('Rafael Lima');
    expect(screen.getByLabelText('Observações')).toHaveValue('');
  });
});
