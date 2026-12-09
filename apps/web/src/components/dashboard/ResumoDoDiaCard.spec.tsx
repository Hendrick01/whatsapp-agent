import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResumoDoDia } from '../../types';
import { ResumoDoDiaCard } from './ResumoDoDiaCard';

const { obterResumoDoDia } = vi.hoisted(() => ({
  obterResumoDoDia: vi.fn(),
}));

vi.mock('../../lib/api', () => ({ obterResumoDoDia }));

function resumo(parcial: Partial<ResumoDoDia> = {}): ResumoDoDia {
  return {
    dia: '2026-12-07',
    periodo: {
      de: '2026-12-07T03:00:00.000Z',
      ate: '2026-12-08T02:59:59.999Z',
    },
    parcial: false,
    leadsNovos: 7,
    atendimento: {
      conversasComHumano: 4,
      conversasRespondidas: 3,
      taxaDeResposta: 0.75,
      tempoMedioPrimeiraRespostaMin: 6,
      conversasNaMedia: 3,
      prazoPrimeiraRespostaMin: 10,
      respondidasNoPrazo: 2,
      taxaNoPrazo: 0.5,
      aindaNoPrazo: 0,
    },
    agenda: {
      agendamentos: 5,
      compareceram: 3,
      faltaram: 1,
      cancelados: 1,
      taxaDeComparecimento: 0.75,
    },
    equipe: [
      { usuarioId: 'rui', nome: 'Rui', respostas: 6, conversas: 1 },
      { usuarioId: 'ana', nome: 'Ana', respostas: 4, conversas: 2 },
    ],
    perdas: {
      total: 4,
      porMotivo: [
        { motivo: 'PRECO', total: 3 },
        { motivo: 'OUTRA_CLINICA', total: 1 },
      ],
    },
    orcamentos: { abertos: 9, paraRetomar: 2 },
    esperandoAgora: { conversas: 0, desde: null },
    ...parcial,
  };
}

describe('ResumoDoDiaCard', () => {
  beforeEach(() => {
    obterResumoDoDia.mockReset();
    obterResumoDoDia.mockResolvedValue(resumo());
  });

  it('abre no dia de ontem, que o servidor resolve no calendario da clinica', async () => {
    render(<ResumoDoDiaCard />);

    expect(await screen.findByText(/07\/12/)).toBeInTheDocument();
    expect(obterResumoDoDia).toHaveBeenCalledWith(undefined);
    expect(screen.getByRole('button', { name: 'Ontem' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('mostra os numeros do dia', async () => {
    render(<ResumoDoDiaCard />);

    expect(await screen.findByText('Leads novos')).toBeInTheDocument();
    expect(screen.getByText('Respondidas em até 10 min')).toBeInTheDocument();
    expect(screen.getByText('50%')).toBeInTheDocument();
    expect(
      screen.getByText('Preço: 3 · Escolheu outra clínica: 1'),
    ).toBeInTheDocument();
    expect(screen.getByText('de 9 em aberto')).toBeInTheDocument();
  });

  it('lista a equipe na ordem que o servidor mandou', async () => {
    render(<ResumoDoDiaCard />);

    const tabela = await screen.findByRole('table');
    const linhas = within(tabela).getAllByRole('row').slice(1);

    expect(linhas.map((linha) => linha.textContent)).toEqual([
      'Rui61',
      'Ana42',
    ]);
  });

  it('hoje pede o parcial e avisa que e ate agora', async () => {
    render(<ResumoDoDiaCard />);
    await screen.findByText(/07\/12/);

    obterResumoDoDia.mockResolvedValue(
      resumo({ dia: '2026-12-08', parcial: true }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Hoje' }));

    expect(obterResumoDoDia).toHaveBeenLastCalledWith('hoje');
    expect(await screen.findByText(/08\/12 \(até agora\)/)).toBeInTheDocument();
  });

  it('avisa quem esta esperando resposta agora', async () => {
    obterResumoDoDia.mockResolvedValue(
      resumo({
        esperandoAgora: { conversas: 3, desde: '2026-12-08T13:10:00.000Z' },
      }),
    );
    render(<ResumoDoDiaCard />);

    expect(
      await screen.findByText(/Agora: 3 pacientes esperando resposta/),
    ).toBeInTheDocument();
  });

  it('sem resposta da equipe no dia, diz isso em vez da tabela vazia', async () => {
    obterResumoDoDia.mockResolvedValue(resumo({ equipe: [] }));
    render(<ResumoDoDiaCard />);

    expect(
      await screen.findByText('Ninguém da equipe respondeu pacientes no dia.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('mostra o erro quando nao carrega', async () => {
    obterResumoDoDia.mockRejectedValue(new Error('Sem permissao'));
    render(<ResumoDoDiaCard />);

    await waitFor(() =>
      expect(screen.getByText('Sem permissao')).toBeInTheDocument(),
    );
  });
});
