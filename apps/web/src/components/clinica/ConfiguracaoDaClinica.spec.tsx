import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConfiguracaoDaClinica as Configuracao } from '../../types';
import { ConfiguracaoDaClinica } from './ConfiguracaoDaClinica';

vi.mock('../../lib/api', async () => {
  const real = await vi.importActual<typeof import('../../lib/api')>(
    '../../lib/api',
  );

  return {
    ...real,
    obterConfiguracaoDaClinica: vi.fn(),
    salvarConfiguracaoDaClinica: vi.fn(),
  };
});

const api = await import('../../lib/api');

function configuracao(parcial: Partial<Configuracao> = {}): Configuracao {
  return {
    id: 'clinica-1',
    nome: 'Clínica Modelo',
    fusoHorario: 'America/Sao_Paulo',
    horarioAtendimento: {
      '1': [{ inicio: '08:00', fim: '18:00' }],
      '6': [{ inicio: '08:00', fim: '12:00' }],
    },
    horarioPadrao: false,
    feriados: {
      nacionais: true,
      carnaval: false,
      corpusChristi: false,
      fechada: ['01-25', '2026-12-24'],
      abre: [],
    },
    recursos: { automacoes: true },
    proximosFeriados: [
      { data: '2026-12-24', nome: 'Feriado da empresa' },
      { data: '2026-12-25', nome: 'Natal' },
    ],
    metaPhoneNumberId: '000000000000000',
    metaWabaId: '111111111111111',
    controlador: {
      razaoSocial: null,
      documento: null,
      encarregadoNome: null,
      contato: null,
      faltando: ['razão social', 'CPF ou CNPJ', 'encarregado', 'contato para pedidos de dados'],
    },
    ...parcial,
  };
}

describe('ConfiguracaoDaClinica (Fase 14.5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.obterConfiguracaoDaClinica).mockResolvedValue(configuracao());
    vi.mocked(api.salvarConfiguracaoDaClinica).mockResolvedValue(configuracao());
  });

  it('marca só os dias configurados', async () => {
    render(<ConfiguracaoDaClinica ehAdmin />);

    expect(await screen.findByLabelText('Segunda')).toBeChecked();
    expect(screen.getByLabelText('Sábado')).toBeChecked();
    expect(screen.getByLabelText('Domingo')).not.toBeChecked();
  });

  it('avisa quando o que vale é o padrão, e não uma escolha da clínica', async () => {
    // Armadilha conhecida desde a Fase 6: sem configuração, o bot atende no
    // horário padrão. A tela não pode apresentar isso como decisão da clínica.
    vi.mocked(api.obterConfiguracaoDaClinica).mockResolvedValue(
      configuracao({ horarioPadrao: true }),
    );

    render(<ConfiguracaoDaClinica ehAdmin />);

    expect(
      await screen.findByText(/é o padrão do sistema, não uma configuração/),
    ).toBeInTheDocument();
  });

  it('desmarcar o dia fecha a clínica nele', async () => {
    render(<ConfiguracaoDaClinica ehAdmin />);

    await userEvent.click(await screen.findByLabelText('Sábado'));
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => {
      const enviado = vi.mocked(api.salvarConfiguracaoDaClinica).mock.calls[0][0];
      expect(enviado.horarioAtendimento).toEqual({
        '1': [{ inicio: '08:00', fim: '18:00' }],
      });
    });
  });

  it('adiciona o intervalo de almoço como segundo bloco', async () => {
    render(<ConfiguracaoDaClinica ehAdmin />);

    await userEvent.click(
      (await screen.findAllByRole('button', { name: 'Intervalo' }))[0],
    );
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => {
      const enviado = vi.mocked(api.salvarConfiguracaoDaClinica).mock.calls[0][0];
      expect(enviado.horarioAtendimento?.['1']).toHaveLength(2);
    });
  });

  it('supervisor não vê os ids da Meta', async () => {
    render(<ConfiguracaoDaClinica ehAdmin={false} />);

    await screen.findByLabelText('Segunda');
    expect(screen.queryByText('WhatsApp da empresa')).not.toBeInTheDocument();
  });

  it('admin só vê os ids da Meta: quem liga é o operador (Lote 8)', async () => {
    render(<ConfiguracaoDaClinica ehAdmin />);

    expect(await screen.findByText('WhatsApp da empresa')).toBeInTheDocument();
    expect(screen.getByText('000000000000000')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /Phone number/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => {
      const enviado = vi.mocked(api.salvarConfiguracaoDaClinica).mock.calls[0][0];
      expect(enviado).not.toHaveProperty('metaPhoneNumberId');
      expect(enviado).not.toHaveProperty('metaWabaId');
    });
  });

  it('supervisor salva só horário e fuso', async () => {
    render(<ConfiguracaoDaClinica ehAdmin={false} />);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Salvar' }),
    );

    await waitFor(() => {
      const enviado = vi.mocked(api.salvarConfiguracaoDaClinica).mock.calls[0][0];
      expect(enviado.recursos).toBeUndefined();
      expect(enviado.fusoHorario).toBe('America/Sao_Paulo');
      expect(enviado).not.toHaveProperty('razaoSocial');
      expect(enviado).not.toHaveProperty('documento');
    });
    expect(screen.queryByText('Quem responde pelos dados (LGPD)')).not.toBeInTheDocument();
  });

  describe('quem responde pelos dados (Lote 11)', () => {
    it('admin vê o que falta e preenche', async () => {
      render(<ConfiguracaoDaClinica ehAdmin />);

      expect(
        await screen.findByText(/Falta: razão social, CPF ou CNPJ, encarregado/),
      ).toBeInTheDocument();

      await userEvent.type(screen.getByLabelText('Razão social'), 'Sorriso Centro Ltda');
      await userEvent.type(screen.getByLabelText(/CPF ou CNPJ/), '12.ABC.345/01DE-35');
      await userEvent.type(screen.getByLabelText(/Encarregado/), 'Ana Souza');
      await userEvent.type(
        screen.getByLabelText(/Contato para pedidos/),
        'privacidade@sorriso.com.br',
      );
      await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));

      await waitFor(() => {
        const enviado = vi.mocked(api.salvarConfiguracaoDaClinica).mock.calls[0][0];
        expect(enviado).toMatchObject({
          razaoSocial: 'Sorriso Centro Ltda',
          documento: '12.ABC.345/01DE-35',
          encarregadoNome: 'Ana Souza',
          privacidadeContato: 'privacidade@sorriso.com.br',
        });
      });
    });

    it('com tudo preenchido, não há aviso e os campos vêm do servidor', async () => {
      vi.mocked(api.obterConfiguracaoDaClinica).mockResolvedValue(
        configuracao({
          controlador: {
            razaoSocial: 'Sorriso Centro Ltda',
            documento: '11.222.333/0001-81',
            encarregadoNome: 'Ana Souza',
            contato: '(11) 3333-4444',
            faltando: [],
          },
        }),
      );

      render(<ConfiguracaoDaClinica ehAdmin />);

      expect(await screen.findByLabelText(/CPF ou CNPJ/)).toHaveValue('11.222.333/0001-81');
      expect(screen.getByLabelText(/Contato para pedidos/)).toHaveValue('(11) 3333-4444');
      expect(screen.queryByText(/^Falta:/)).not.toBeInTheDocument();
    });
  });

  it('mostra a recusa do servidor sem apagar o que foi editado', async () => {
    vi.mocked(api.salvarConfiguracaoDaClinica).mockRejectedValue(
      new api.ApiError(400, 'As janelas do dia 1 se sobrepoem'),
    );

    render(<ConfiguracaoDaClinica ehAdmin />);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Salvar' }),
    );

    expect(
      await screen.findByText('As janelas do dia 1 se sobrepoem'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Segunda')).toBeChecked();
  });

  describe('recursos (Lote 2)', () => {
    it('admin desliga as automações só desta clínica', async () => {
      render(<ConfiguracaoDaClinica ehAdmin />);

      await userEvent.click(await screen.findByLabelText(/^Automações:/));
      await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));

      await waitFor(() =>
        expect(
          vi.mocked(api.salvarConfiguracaoDaClinica).mock.calls[0][0].recursos,
        ).toEqual({ automacoes: false }),
      );
    });

    it('supervisor não vê nem manda as chaves', async () => {
      render(<ConfiguracaoDaClinica ehAdmin={false} />);

      await screen.findByLabelText('Segunda');
      expect(screen.queryByText('Recursos')).not.toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));
      await waitFor(() =>
        expect(
          vi.mocked(api.salvarConfiguracaoDaClinica).mock.calls[0][0].recursos,
        ).toBeUndefined(),
      );
    });
  });

  describe('feriados (Lote 1)', () => {
    it('mostra as regras e as datas como a recepção escreve', async () => {
      render(<ConfiguracaoDaClinica ehAdmin={false} />);

      expect(
        await screen.findByLabelText('Fechar nos feriados nacionais'),
      ).toBeChecked();
      expect(
        screen.getByLabelText('Fechar no Carnaval (segunda e terça)'),
      ).not.toBeChecked();
      expect(
        screen.getByLabelText('Outras datas em que a empresa fecha'),
      ).toHaveValue('25/01\n24/12/2026');
      expect(screen.getByText('25/12/2026 — Natal')).toBeInTheDocument();
    });

    it('salva as datas no formato do servidor', async () => {
      render(<ConfiguracaoDaClinica ehAdmin={false} />);

      await userEvent.click(
        await screen.findByLabelText('Fechar no Carnaval (segunda e terça)'),
      );
      const abre = screen.getByLabelText('Feriados em que a empresa abre');
      await userEvent.type(abre, '20/11');
      await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));

      await waitFor(() =>
        expect(
          vi.mocked(api.salvarConfiguracaoDaClinica).mock.calls[0][0].feriados,
        ).toEqual({
          nacionais: true,
          carnaval: true,
          corpusChristi: false,
          fechada: ['01-25', '2026-12-24'],
          abre: ['11-20'],
        }),
      );
    });

    it('recusa data que não existe sem chamar o servidor', async () => {
      render(<ConfiguracaoDaClinica ehAdmin={false} />);

      const fechada = await screen.findByLabelText(
        'Outras datas em que a empresa fecha',
      );
      await userEvent.type(fechada, '{enter}31/02');
      await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));

      expect(await screen.findByText(/Data inválida: 31\/02/)).toBeInTheDocument();
      expect(api.salvarConfiguracaoDaClinica).not.toHaveBeenCalled();
    });
  });

  it('confirma quando salva', async () => {
    render(<ConfiguracaoDaClinica ehAdmin />);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Salvar' }),
    );

    expect(await screen.findByText('Configuração salva.')).toBeInTheDocument();
  });
});
