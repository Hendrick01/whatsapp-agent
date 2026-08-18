import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Metricas } from '../../types';
import { Dashboard } from './Dashboard';

vi.mock('../../lib/api', () => ({
  obterMetricas: vi.fn(),
  definirInvestimento: vi.fn(),
}));

const { obterMetricas, definirInvestimento } = await import('../../lib/api');

function metricas(parcial: Partial<Metricas> = {}): Metricas {
  return {
    periodo: { de: '2026-07-19T00:00:00.000Z', ate: '2026-08-18T23:59:59.000Z' },
    leads: {
      recebidos: 42,
      porCampanha: [
        { rotulo: 'Implante agosto', total: 30 },
        { rotulo: 'Orgânico', total: 12 },
      ],
      porCidade: [
        { rotulo: 'São Paulo', total: 25, estimados: 20 },
        { rotulo: 'Santo André', total: 17, estimados: 0 },
      ],
    },
    atendimento: {
      conversasComHumano: 40,
      conversasRespondidas: 34,
      taxaDeResposta: 0.85,
      tempoMedioPrimeiraRespostaMin: 7.4,
      conversasNaMedia: 34,
    },
    agenda: {
      agendamentos: 20,
      compareceram: 12,
      faltaram: 4,
      cancelados: 1,
      taxaDeComparecimento: 0.75,
    },
    conversoes: {
      porAtendente: [
        {
          usuarioId: 'ana',
          nome: 'Ana',
          marcadas: 12,
          compareceram: 9,
          faltaram: 3,
        },
      ],
      porDentista: [
        { dentistaId: 'd1', nome: 'Dra. Silva', atendidas: 8, faltas: 2 },
      ],
    },
    campanhas: [
      {
        campanhaId: 'camp-1',
        nome: 'Implante agosto',
        leads: 30,
        receita: 2400,
        investimento: 1000,
        roi: 1.4,
      },
      {
        campanhaId: 'camp-2',
        nome: 'Orgânico',
        leads: 12,
        receita: 300,
        investimento: null,
        roi: null,
      },
    ],
    ...parcial,
  };
}

describe('Dashboard (ETP12)', () => {
  beforeEach(() => {
    vi.mocked(obterMetricas).mockResolvedValue(metricas());
  });

  it('mostra os indicadores da etapa como numeros de destaque', async () => {
    render(<Dashboard />);

    expect(await screen.findByText('42')).toBeInTheDocument();
    expect(screen.getByText('85%')).toBeInTheDocument();
    expect(screen.getByText('7.4 min')).toBeInTheDocument();
    expect(screen.getByText('20')).toBeInTheDocument();
    expect(screen.getByText('75%')).toBeInTheDocument();
    expect(screen.getByText('34 de 40 conversas')).toBeInTheDocument();
  });

  it('mostra leads por campanha e por cidade nas barras', async () => {
    render(<Dashboard />);

    // O titulo da barra e o que descreve o dado no hover — e serve de ancora
    // aqui, ja que o nome da campanha tambem aparece na tabela de ROI.
    expect(
      await screen.findByTitle('Implante agosto: 30'),
    ).toBeInTheDocument();
    expect(screen.getByTitle('São Paulo: 25')).toBeInTheDocument();
    expect(screen.getByTitle('Santo André: 17')).toBeInTheDocument();
  });

  it('avisa quanto da cidade foi estimado pelo DDD', async () => {
    render(<Dashboard />);

    expect(await screen.findByText('· 20 pelo DDD')).toBeInTheDocument();
  });

  it('mostra conversoes por atendente e por dentista', async () => {
    render(<Dashboard />);

    expect(
      await screen.findByRole('columnheader', { name: 'Marcadas' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('columnheader', { name: 'Atendidas' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Ana')).toBeInTheDocument();
    expect(screen.getByText('Dra. Silva')).toBeInTheDocument();
  });

  it('mostra receita e ROI, e travessao quando falta investimento', async () => {
    render(<Dashboard />);

    expect(await screen.findByText('140%')).toBeInTheDocument();
    expect(screen.getByLabelText('Investimento em Implante agosto')).toHaveValue(
      '1000',
    );
    expect(screen.getByLabelText('Investimento em Orgânico')).toHaveValue('');
  });

  it('salva o investimento e recarrega as metricas', async () => {
    vi.mocked(definirInvestimento).mockResolvedValue({
      id: 'camp-2',
      nome: 'Orgânico',
      canal: 'ORGANICO',
      ativa: true,
      investimento: 500,
      leads: 12,
    });

    render(<Dashboard />);

    const campo = await screen.findByLabelText('Investimento em Orgânico');
    await userEvent.type(campo, '500');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() =>
      expect(definirInvestimento).toHaveBeenCalledWith('camp-2', 500),
    );
    expect(obterMetricas).toHaveBeenCalledTimes(2);
  });

  it('troca o periodo pelos atalhos e busca de novo', async () => {
    render(<Dashboard />);
    await screen.findByText('42');

    await userEvent.click(screen.getByRole('button', { name: '7 dias' }));

    await waitFor(() => expect(obterMetricas).toHaveBeenCalledTimes(2));
  });

  it('nao inventa numero quando o periodo esta vazio', async () => {
    vi.mocked(obterMetricas).mockResolvedValue(
      metricas({
        leads: { recebidos: 0, porCampanha: [], porCidade: [] },
        atendimento: {
          conversasComHumano: 0,
          conversasRespondidas: 0,
          taxaDeResposta: null,
          tempoMedioPrimeiraRespostaMin: null,
          conversasNaMedia: 0,
        },
        agenda: {
          agendamentos: 0,
          compareceram: 0,
          faltaram: 0,
          cancelados: 0,
          taxaDeComparecimento: null,
        },
        conversoes: { porAtendente: [], porDentista: [] },
      }),
    );

    render(<Dashboard />);

    expect(
      await screen.findByText('Nenhuma consulta marcada no período.'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(3);
  });

  it('mostra o erro quando a leitura falha', async () => {
    vi.mocked(obterMetricas).mockRejectedValue(new Error('403'));

    render(<Dashboard />);

    expect(await screen.findByText('403')).toBeInTheDocument();
  });
});
