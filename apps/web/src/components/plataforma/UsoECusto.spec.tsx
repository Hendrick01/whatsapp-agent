import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UsoDaEmpresa, UsoDoMes } from '../../types';
import { lerReais, mesVizinho, nomeDoMes, UsoECusto } from './UsoECusto';

vi.mock('../../lib/api', async () => {
  const real = await vi.importActual<typeof import('../../lib/api')>(
    '../../lib/api',
  );

  return {
    ...real,
    obterUsoDoMes: vi.fn(),
    definirTetoDaEmpresa: vi.fn(),
    baixarPlanilhaDoUso: vi.fn(),
  };
});
vi.mock('../../lib/qr', () => ({ baixar: vi.fn() }));

const api = await import('../../lib/api');
const { baixar } = await import('../../lib/qr');

const empresa = (extra: Partial<UsoDaEmpresa> = {}): UsoDaEmpresa => ({
  id: 'e1',
  nome: 'Padaria São João',
  slug: 'padaria-sao-joao',
  ativa: true,
  fusoHorario: 'America/Sao_Paulo',
  periodo: { de: '2026-12-01T03:00:00.000Z', ate: '2027-01-01T03:00:00.000Z' },
  conversas: 12,
  mensagens: { recebidas: 40, enviadas: 30, falharam: 0 },
  custo: {
    cobradas: 200,
    gratuitas: 25,
    porCategoria: [
      { categoria: 'marketing', mensagens: 200, precoUnitario: 0.32, total: 64 },
    ],
    total: 64,
    incompleto: false,
    aguardandoMeta: 0,
  },
  teto: { valor: 50, proprio: false, acima: true },
  ...extra,
});

const uso = (extra: Partial<UsoDoMes> = {}): UsoDoMes => ({
  mes: '2026-12',
  precos: { marketing: 0.32, utility: 0.035 },
  tetoPadrao: 50,
  empresas: [
    empresa(),
    empresa({
      id: 'e2',
      nome: 'Loja Manaus',
      fusoHorario: 'America/Manaus',
      conversas: 3,
      custo: {
        cobradas: 10,
        gratuitas: 0,
        porCategoria: [],
        total: 0.35,
        incompleto: false,
        aguardandoMeta: 1,
      },
      teto: { valor: 300, proprio: true, acima: false },
    }),
  ],
  total: {
    conversas: 15,
    recebidas: 45,
    enviadas: 34,
    falharam: 0,
    cobradas: 210,
    gratuitas: 25,
    aguardandoMeta: 1,
    custo: 64.35,
    incompleto: false,
    acimaDoTeto: 1,
  },
  ...extra,
});

const linhaDe = (nome: string) =>
  screen.getByRole('cell', { name: new RegExp(nome) }).closest('tr')!;

describe('Uso e custo (Lote 9)', () => {
  beforeEach(() => {
    vi.mocked(api.obterUsoDoMes).mockReset().mockResolvedValue(uso());
    vi.mocked(api.definirTetoDaEmpresa).mockReset();
    vi.mocked(api.baixarPlanilhaDoUso).mockReset();
    vi.mocked(baixar).mockReset();
  });

  it('mostra o total do mes e cada empresa, marcando quem passou do teto', async () => {
    render(<UsoECusto />);

    expect(await screen.findByText('Dezembro de 2026')).toBeInTheDocument();
    expect(api.obterUsoDoMes).toHaveBeenCalledWith(undefined);
    expect(screen.getByText(/64,35/)).toBeInTheDocument();

    const padaria = linhaDe('Padaria');
    expect(padaria).toHaveClass('acima-do-teto');
    expect(within(padaria).getByText(/passou do teto/)).toBeInTheDocument();
    expect(within(padaria).getByText(/\(padrão\)/)).toBeInTheDocument();

    const manaus = linhaDe('Loja Manaus');
    expect(manaus).not.toHaveClass('acima-do-teto');
    expect(within(manaus).queryByText(/passou do teto/)).toBeNull();
    expect(within(manaus).getByText(/300,00/)).toBeInTheDocument();
    expect(
      screen.getByText(/1 mensagem enviada ainda sem a informação de cobrança/),
    ).toBeInTheDocument();
  });

  it('troca de mes pelas setas, inclusive na virada do ano', async () => {
    render(<UsoECusto />);
    await screen.findByText('Dezembro de 2026');

    vi.mocked(api.obterUsoDoMes).mockResolvedValue(uso({ mes: '2027-01' }));
    await userEvent.click(screen.getByRole('button', { name: 'Mês seguinte' }));

    await waitFor(() =>
      expect(api.obterUsoDoMes).toHaveBeenLastCalledWith('2027-01'),
    );
    expect(await screen.findByText('Janeiro de 2027')).toBeInTheDocument();
  });

  it('o detalhe abre a empresa por categoria, com o fuso dela', async () => {
    render(<UsoECusto />);
    await screen.findByText('Dezembro de 2026');

    await userEvent.click(
      screen.getByRole('button', { name: 'Detalhe de Padaria São João' }),
    );

    expect(screen.getByText(/fuso America\/Sao_Paulo/)).toBeInTheDocument();
    const marketing = screen.getByRole('cell', { name: 'Marketing' }).closest('tr')!;
    expect(within(marketing).getByText(/0,32/)).toBeInTheDocument();
    expect(within(marketing).getByText(/64,00/)).toBeInTheDocument();
  });

  it('grava o teto digitado com virgula e recarrega o mes', async () => {
    vi.mocked(api.definirTetoDaEmpresa).mockResolvedValue({} as never);
    render(<UsoECusto />);
    await screen.findByText('Dezembro de 2026');

    await userEvent.click(
      screen.getByRole('button', { name: 'Teto de Padaria São João' }),
    );
    const campo = screen.getByLabelText(/Teto do custo da Meta por mês/);
    expect(campo).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Usar o padrão' })).toBeDisabled();

    await userEvent.type(campo, '300,50');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(api.definirTetoDaEmpresa).toHaveBeenCalledWith('e1', 300.5);
    await waitFor(() => expect(api.obterUsoDoMes).toHaveBeenCalledTimes(2));
    expect(screen.queryByLabelText(/Teto do custo da Meta por mês/)).toBeNull();
  });

  it('"Usar o padrao" manda null para quem tem teto proprio', async () => {
    vi.mocked(api.definirTetoDaEmpresa).mockResolvedValue({} as never);
    render(<UsoECusto />);
    await screen.findByText('Dezembro de 2026');

    await userEvent.click(screen.getByRole('button', { name: 'Teto de Loja Manaus' }));
    expect(screen.getByLabelText(/Teto do custo da Meta por mês/)).toHaveValue(
      '300',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Usar o padrão' }));

    expect(api.definirTetoDaEmpresa).toHaveBeenCalledWith('e2', null);
  });

  it('valor invalido nao salva', async () => {
    render(<UsoECusto />);
    await screen.findByText('Dezembro de 2026');

    await userEvent.click(
      screen.getByRole('button', { name: 'Teto de Padaria São João' }),
    );
    await userEvent.type(
      screen.getByLabelText(/Teto do custo da Meta por mês/),
      '-10',
    );

    expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled();
    expect(screen.getByText(/Use um valor em reais/)).toBeInTheDocument();
  });

  it('baixa a planilha do mes que esta na tela', async () => {
    const arquivo = new Blob(['csv']);
    vi.mocked(api.baixarPlanilhaDoUso).mockResolvedValue(arquivo);
    render(<UsoECusto />);
    await screen.findByText('Dezembro de 2026');

    await userEvent.click(screen.getByRole('button', { name: 'Baixar planilha' }));

    expect(api.baixarPlanilhaDoUso).toHaveBeenCalledWith('2026-12');
    await waitFor(() =>
      expect(baixar).toHaveBeenCalledWith(arquivo, 'uso-e-custo-2026-12.csv'),
    );
  });

  it('avisa quando falta preco para alguma categoria', async () => {
    vi.mocked(api.obterUsoDoMes).mockResolvedValue(
      uso({ total: { ...uso().total, incompleto: true } }),
    );
    render(<UsoECusto />);

    expect(
      await screen.findByText(/categoria sem preço configurado/),
    ).toBeInTheDocument();
  });

  it('contas do mes e do valor', () => {
    expect(mesVizinho('2026-12', 1)).toBe('2027-01');
    expect(mesVizinho('2026-01', -1)).toBe('2025-12');
    expect(nomeDoMes('2026-03')).toBe('Março de 2026');
    expect(lerReais('300')).toBe(300);
    expect(lerReais(' 300,5 ')).toBe(300.5);
    expect(lerReais('0')).toBe(0);
    for (const ruim of ['', '-1', '1,234', 'cem', '1.000,00']) {
      expect(lerReais(ruim)).toBeNull();
    }
  });
});
