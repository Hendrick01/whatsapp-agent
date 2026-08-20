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
    metaPhoneNumberId: '000000000000000',
    metaWabaId: '111111111111111',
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
    expect(screen.queryByLabelText('Phone number ID')).not.toBeInTheDocument();
  });

  it('supervisor salva só horário e fuso', async () => {
    render(<ConfiguracaoDaClinica ehAdmin={false} />);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Salvar' }),
    );

    await waitFor(() => {
      const enviado = vi.mocked(api.salvarConfiguracaoDaClinica).mock.calls[0][0];
      expect(enviado.metaPhoneNumberId).toBeUndefined();
      expect(enviado.fusoHorario).toBe('America/Sao_Paulo');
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

  it('confirma quando salva', async () => {
    render(<ConfiguracaoDaClinica ehAdmin />);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Salvar' }),
    );

    expect(await screen.findByText('Configuração salva.')).toBeInTheDocument();
  });
});
