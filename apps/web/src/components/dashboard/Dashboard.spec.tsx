import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustoMeta, Metricas } from '../../types';
import { Dashboard } from './Dashboard';

// O resumo do dia (Lote 2) tem teste proprio; aqui so atrapalharia as chamadas.
vi.mock('./ResumoDoDiaCard', () => ({ ResumoDoDiaCard: () => null }));

vi.mock('../../lib/api', () => ({
  obterMetricas: vi.fn(),
  definirInvestimento: vi.fn(),
  obterCustoMeta: vi.fn(),
}));

const { obterMetricas, definirInvestimento, obterCustoMeta } = await import(
  '../../lib/api'
);

function custo(parcial: Partial<CustoMeta> = {}): CustoMeta {
  return {
    periodo: { de: '2026-11-08T03:00:00.000Z', ate: '2026-12-09T02:59:59.000Z' },
    cobradas: 310,
    gratuitas: 40,
    porCategoria: [
      { categoria: 'utility', mensagens: 300, precoUnitario: 0.035, total: 10.5 },
      { categoria: 'marketing', mensagens: 10, precoUnitario: 0.32, total: 3.2 },
    ],
    total: 13.7,
    incompleto: false,
    mesAtual: {
      de: '2026-12-01T03:00:00.000Z',
      total: 4.2,
      limite: null,
      acimaDoLimite: false,
    },
    precos: { marketing: 0.32, utility: 0.035 },
    ...parcial,
  };
}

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
      prazoPrimeiraRespostaMin: 10,
      respondidasNoPrazo: 24,
      taxaNoPrazo: 0.625,
      aindaNoPrazo: 2,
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
    vi.mocked(obterCustoMeta).mockResolvedValue(custo());
  });

  describe('custo da Meta (Lote 1)', () => {
    it('mostra o total do periodo, o do mes e a conta por categoria', async () => {
      render(<Dashboard />);

      expect(
        await screen.findByText('Custo da Meta (estimativa)'),
      ).toBeInTheDocument();
      expect(await screen.findByText('R$ 13,70')).toBeInTheDocument();
      expect(screen.getByText('310 mensagens cobradas')).toBeInTheDocument();
      expect(screen.getByText('R$ 4,20')).toBeInTheDocument();
      expect(screen.getByText('sem teto configurado')).toBeInTheDocument();
      expect(screen.getByText('Utilidade')).toBeInTheDocument();
      expect(screen.getByText('R$ 0,035')).toBeInTheDocument();
      expect(screen.getByText('R$ 10,50')).toBeInTheDocument();
    });

    it('pede o custo do mesmo periodo do dashboard', async () => {
      render(<Dashboard />);

      await screen.findByText('Custo da Meta (estimativa)');
      await waitFor(() => expect(obterCustoMeta).toHaveBeenCalled());

      const pedidoMetricas = vi.mocked(obterMetricas).mock.calls[0][0];
      expect(vi.mocked(obterCustoMeta).mock.calls[0][0]).toEqual(pedidoMetricas);
    });

    it('avisa quando o mes passou do teto', async () => {
      vi.mocked(obterCustoMeta).mockResolvedValue(
        custo({
          mesAtual: {
            de: '2026-12-01T03:00:00.000Z',
            total: 150,
            limite: 100,
            acimaDoLimite: true,
          },
        }),
      );

      render(<Dashboard />);

      expect(
        await screen.findByText(/passou do teto de R\$ 100,00/),
      ).toBeInTheDocument();
    });

    it('avisa quando falta preco para alguma categoria', async () => {
      vi.mocked(obterCustoMeta).mockResolvedValue(
        custo({
          incompleto: true,
          porCategoria: [
            {
              categoria: 'authentication_international',
              mensagens: 5,
              precoUnitario: null,
              total: null,
            },
          ],
        }),
      );

      render(<Dashboard />);

      expect(await screen.findByText('sem preço')).toBeInTheDocument();
      expect(
        screen.getByText(/categoria sem preço configurado/),
      ).toBeInTheDocument();
    });

    it('falha do custo nao derruba o resto do dashboard', async () => {
      vi.mocked(obterCustoMeta).mockRejectedValue(new Error('custo fora'));

      render(<Dashboard />);

      expect(await screen.findByText('custo fora')).toBeInTheDocument();
      expect(screen.getByText('42')).toBeInTheDocument();
    });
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

  it('respondidas no prazo mostram quem ficou sem resposta (Lote 2)', async () => {
    render(<Dashboard />);

    expect(
      await screen.findByText('Respondidas em até 10 min'),
    ).toBeInTheDocument();
    // 24 de (34 respondidas + 4 vencidas sem resposta).
    expect(screen.getByText('63%')).toBeInTheDocument();
    expect(
      screen.getByText('24 no prazo · 4 sem resposta · 2 ainda no prazo'),
    ).toBeInTheDocument();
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
          prazoPrimeiraRespostaMin: 10,
          respondidasNoPrazo: 0,
          taxaNoPrazo: null,
          aindaNoPrazo: 0,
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
