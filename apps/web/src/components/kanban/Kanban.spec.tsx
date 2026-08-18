import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ColunaDoFunil, StatusFunil } from '../../types';
import { Kanban, ROTULOS } from './Kanban';

const { listarQuadro, moverCartao } = vi.hoisted(() => ({
  listarQuadro: vi.fn(),
  moverCartao: vi.fn(),
}));

vi.mock('../../lib/api', () => ({ listarQuadro, moverCartao }));

// O quadro assina eventos do socket; aqui só precisamos que o hook exista.
vi.mock('../../contexts/RealtimeContext', () => ({
  useEventoRealtime: vi.fn(),
}));

function coluna(
  status: StatusFunil,
  cartoes: ColunaDoFunil['cartoes'] = [],
  total = cartoes.length,
): ColunaDoFunil {
  return { status, total, cartoes };
}

const marina = {
  clienteId: 'cliente-1',
  nome: 'Marina Alves',
  telefone: '5511970000101',
  origem: 'Facebook',
  tratamento: 'Implante',
  atualizadoEm: new Date().toISOString(),
  conversaId: 'conversa-1',
  statusConversa: 'AGUARDANDO' as const,
  atendenteId: null,
};

const semNome = {
  ...marina,
  clienteId: 'cliente-2',
  nome: null,
  telefone: '5511970000102',
  tratamento: null,
  conversaId: null,
  statusConversa: null,
};

const quadro: ColunaDoFunil[] = [
  coluna('NOVO_LEAD', [marina], 12),
  coluna('EM_ATENDIMENTO', [semNome]),
  coluna('ORCAMENTO'),
  coluna('AGENDADO'),
  coluna('CONCLUIDO'),
  coluna('FALTOU'),
  coluna('PERDIDO'),
];

describe('Kanban', () => {
  beforeEach(() => {
    listarQuadro.mockResolvedValue(quadro);
    moverCartao.mockResolvedValue(marina);
  });

  it('mostra as sete colunas da ETP7', async () => {
    render(<Kanban aoAbrirConversa={vi.fn()} />);

    for (const rotulo of Object.values(ROTULOS)) {
      expect(
        await screen.findByRole('heading', { name: rotulo }),
      ).toBeInTheDocument();
    }
  });

  it('mostra o total da coluna, e nao apenas os cartoes carregados', async () => {
    render(<Kanban aoAbrirConversa={vi.fn()} />);

    const novos = (await screen.findByRole('heading', { name: 'Novos Leads' }))
      .closest('section') as HTMLElement;

    expect(within(novos).getByText('12')).toBeInTheDocument();
    expect(within(novos).getByText('Marina Alves')).toBeInTheDocument();
  });

  it('cartao sem nome cai no telefone, e sem tratamento avisa', async () => {
    render(<Kanban aoAbrirConversa={vi.fn()} />);

    expect(await screen.findByText('5511970000102')).toBeInTheDocument();
    expect(
      screen.getByText(/Sem tratamento informado · Facebook/),
    ).toBeInTheDocument();
  });

  it('coluna vazia diz que esta vazia', async () => {
    render(<Kanban aoAbrirConversa={vi.fn()} />);

    expect((await screen.findAllByText('Vazia')).length).toBe(5);
  });

  it('mover pelo seletor chama a API com a coluna de destino', async () => {
    render(<Kanban aoAbrirConversa={vi.fn()} />);

    const seletor = await screen.findByLabelText('Mover Marina Alves para');
    await userEvent.selectOptions(seletor, 'ORCAMENTO');

    expect(moverCartao).toHaveBeenCalledWith('cliente-1', 'ORCAMENTO');
    // Recarrega depois de mover, para o quadro refletir o servidor.
    await waitFor(() => expect(listarQuadro).toHaveBeenCalledTimes(2));
  });

  it('mostra o erro e recarrega quando o servidor recusa a mudanca', async () => {
    moverCartao.mockRejectedValue(new Error('Cliente nao encontrado'));
    render(<Kanban aoAbrirConversa={vi.fn()} />);

    await userEvent.selectOptions(
      await screen.findByLabelText('Mover Marina Alves para'),
      'PERDIDO',
    );

    expect(
      await screen.findByText('Cliente nao encontrado'),
    ).toBeInTheDocument();
    await waitFor(() => expect(listarQuadro).toHaveBeenCalledTimes(2));
  });

  it('abrir leva a conversa do cartao para o painel de atendimento', async () => {
    const aoAbrirConversa = vi.fn();
    render(<Kanban aoAbrirConversa={aoAbrirConversa} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Abrir' }));

    expect(aoAbrirConversa).toHaveBeenCalledWith('conversa-1');
  });

  it('cartao sem conversa aberta nao oferece o botao abrir', async () => {
    render(<Kanban aoAbrirConversa={vi.fn()} />);

    await screen.findByText('5511970000102');
    expect(screen.getAllByRole('button', { name: 'Abrir' })).toHaveLength(1);
  });

  it('busca refaz a consulta com o termo digitado', async () => {
    render(<Kanban aoAbrirConversa={vi.fn()} />);
    await screen.findByText('Marina Alves');

    await userEvent.type(screen.getByPlaceholderText(/Buscar/), 'mar');

    await waitFor(() => expect(listarQuadro).toHaveBeenLastCalledWith('mar'));
  });

  it('avisa quando o quadro nao carrega', async () => {
    listarQuadro.mockRejectedValue(new Error('Erro 500'));
    render(<Kanban aoAbrirConversa={vi.fn()} />);

    expect(await screen.findByText('Erro 500')).toBeInTheDocument();
  });
});
