import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClienteDoPedido, ConfiguracaoDaClinica } from '../../types';
import { PedidosDoTitular, telefoneLegivel } from './PedidosDoTitular';

vi.mock('../../lib/api', async () => {
  const real = await vi.importActual<typeof import('../../lib/api')>(
    '../../lib/api',
  );

  return {
    ...real,
    obterConfiguracaoDaClinica: vi.fn(),
    buscarTitular: vi.fn(),
    baixarDadosDoTitular: vi.fn(),
    esquecerCliente: vi.fn(),
  };
});

vi.mock('../../lib/qr', () => ({ baixar: vi.fn() }));

const api = await import('../../lib/api');
const qr = await import('../../lib/qr');

const maria: ClienteDoPedido = {
  id: '88f40ca0-9e6a-46c4-b33f-de7375d60a33',
  nome: 'Maria das Dores',
  telefone: '5511987654321',
  cadastradoEm: '2026-11-01T12:59:00.000Z',
  etapa: 'Orçamento',
};

const outra: ClienteDoPedido = {
  ...maria,
  id: '11111111-2222-4333-8444-555555555555',
  nome: 'Maria Souza',
  telefone: '552187654321',
};

function configuracao(faltando: string[]): ConfiguracaoDaClinica {
  return {
    controlador: {
      razaoSocial: null,
      documento: null,
      encarregadoNome: null,
      contato: null,
      faltando,
    },
  } as unknown as ConfiguracaoDaClinica;
}

describe('PedidosDoTitular (Lote 11)', () => {
  const onAlterou = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.obterConfiguracaoDaClinica).mockResolvedValue(configuracao([]));
    vi.mocked(api.buscarTitular).mockResolvedValue({
      clientes: [maria],
      buscaPorNomeLimitada: false,
    });
    vi.mocked(api.baixarDadosDoTitular).mockResolvedValue(
      new Blob(['zip'], { type: 'application/zip' }),
    );
    vi.mocked(api.esquecerCliente).mockResolvedValue({
      clienteId: maria.id,
      anonimizadoEm: '2026-12-10T13:00:00.000Z',
    });
  });

  async function buscarMaria() {
    render(<PedidosDoTitular onAlterou={onAlterou} />);
    await userEvent.type(screen.getByLabelText('Telefone com DDD ou nome'), '11 98765-4321');
    await userEvent.click(screen.getByRole('button', { name: 'Buscar' }));
  }

  it('formata o telefone para a equipe conferir', () => {
    expect(telefoneLegivel('5511987654321')).toBe('+55 (11) 98765-4321');
    expect(telefoneLegivel('551187654321')).toBe('+55 (11) 8765-4321');
    expect(telefoneLegivel('14155550100')).toBe('+14155550100');
  });

  it('avisa o que falta na Configuração para a declaração sair completa', async () => {
    vi.mocked(api.obterConfiguracaoDaClinica).mockResolvedValue(
      configuracao(['encarregado', 'contato para pedidos de dados']),
    );

    render(<PedidosDoTitular onAlterou={onAlterou} />);

    expect(
      await screen.findByText(/A declaração vai sair sem: encarregado, contato para pedidos de dados/),
    ).toBeInTheDocument();
  });

  it('um resultado só já vem escolhido; as ações esperam o motivo', async () => {
    await buscarMaria();

    expect(api.buscarTitular).toHaveBeenCalledWith('11 98765-4321');
    expect(
      await screen.findByRole('heading', { name: 'Maria das Dores · +55 (11) 98765-4321' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Baixar os dados' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Apagar a pedido do titular' })).toBeDisabled();
  });

  it('baixa o .zip com o motivo', async () => {
    await buscarMaria();
    await userEvent.type(
      await screen.findByLabelText('Como chegou o pedido'),
      'Pedido pelo WhatsApp em 10/12',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Baixar os dados' }));

    await waitFor(() =>
      expect(api.baixarDadosDoTitular).toHaveBeenCalledWith(
        maria.id,
        'Pedido pelo WhatsApp em 10/12',
      ),
    );
    expect(qr.baixar).toHaveBeenCalledWith(
      expect.any(Blob),
      expect.stringMatching(/^dados-\d{4}-\d{2}-\d{2}-88f40ca0\.zip$/),
    );
    expect(await screen.findByText(/Cópia baixada/)).toBeInTheDocument();
    expect(onAlterou).toHaveBeenCalled();
  });

  it('mostra a recusa da API, como a de cadastro já anonimizado', async () => {
    vi.mocked(api.baixarDadosDoTitular).mockRejectedValue(
      new api.ApiError(409, 'Este cadastro foi anonimizado em 2026-12-10'),
    );

    await buscarMaria();
    await userEvent.type(await screen.findByLabelText('Como chegou o pedido'), 'Pedido do titular');
    await userEvent.click(screen.getByRole('button', { name: 'Baixar os dados' }));

    expect(
      await screen.findByText('Este cadastro foi anonimizado em 2026-12-10'),
    ).toBeInTheDocument();
    expect(qr.baixar).not.toHaveBeenCalled();
  });

  it('apagar pede confirmação, manda o motivo e tira a pessoa da lista', async () => {
    await buscarMaria();
    await userEvent.type(await screen.findByLabelText('Como chegou o pedido'), 'Pedido por e-mail em 10/12');
    await userEvent.click(screen.getByRole('button', { name: 'Apagar a pedido do titular' }));

    expect(api.esquecerCliente).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Não dá para desfazer');

    await userEvent.click(screen.getByRole('button', { name: 'Apagar de vez' }));

    await waitFor(() =>
      expect(api.esquecerCliente).toHaveBeenCalledWith(maria.id, 'Pedido por e-mail em 10/12'),
    );
    expect(await screen.findByText(/Cadastro de Maria das Dores anonimizado em/)).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(onAlterou).toHaveBeenCalled();
  });

  it('cancelar a confirmação não apaga nada', async () => {
    await buscarMaria();
    await userEvent.type(await screen.findByLabelText('Como chegou o pedido'), 'Pedido do titular');
    await userEvent.click(screen.getByRole('button', { name: 'Apagar a pedido do titular' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

    expect(screen.getByRole('button', { name: 'Baixar os dados' })).toBeInTheDocument();
    expect(api.esquecerCliente).not.toHaveBeenCalled();
  });

  it('com mais de um resultado, a equipe escolhe quem é', async () => {
    vi.mocked(api.buscarTitular).mockResolvedValue({
      clientes: [maria, outra],
      buscaPorNomeLimitada: true,
    });

    render(<PedidosDoTitular onAlterou={onAlterou} />);
    await userEvent.type(screen.getByLabelText('Telefone com DDD ou nome'), 'maria');
    await userEvent.click(screen.getByRole('button', { name: 'Buscar' }));

    expect(await screen.findAllByRole('radio')).toHaveLength(2);
    expect(screen.getByText(/olhou só os cadastros mais recentes/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Como chegou o pedido')).not.toBeInTheDocument();

    await userEvent.click(screen.getAllByRole('radio')[0]);
    await userEvent.type(screen.getByLabelText('Como chegou o pedido'), 'Pedido da Maria das Dores');
    await userEvent.click(screen.getAllByRole('radio')[1]);

    expect(
      screen.getByRole('heading', { name: 'Maria Souza · +55 (21) 8765-4321' }),
    ).toBeInTheDocument();
    // O motivo da outra pessoa nao vem junto.
    expect(screen.getByLabelText('Como chegou o pedido')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Baixar os dados' })).toBeDisabled();
  });

  it('ninguém encontrado diz o que conferir', async () => {
    vi.mocked(api.buscarTitular).mockResolvedValue({
      clientes: [],
      buscaPorNomeLimitada: false,
    });

    await buscarMaria();

    expect(await screen.findByText(/Ninguém encontrado/)).toBeInTheDocument();
  });
});
