import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgendarConsulta } from './AgendarConsulta';

const { criarAgendamento, listarAgenda, listarDentistas } = vi.hoisted(() => ({
  criarAgendamento: vi.fn(),
  listarAgenda: vi.fn(),
  listarDentistas: vi.fn(),
}));

vi.mock('../../lib/api', () => ({
  criarAgendamento,
  listarAgenda,
  listarDentistas,
}));

function montar(tratamento: string | null = 'Implante') {
  render(
    <AgendarConsulta
      clienteId="cliente-1"
      conversaId="conversa-1"
      tratamento={tratamento}
    />,
  );
}

describe('AgendarConsulta', () => {
  beforeEach(() => {
    listarAgenda.mockResolvedValue([]);
    listarDentistas.mockResolvedValue([
      { id: 'd1', nome: 'Dra. Silva', especialidade: null, ativo: true, usuarioId: null },
    ]);
    criarAgendamento.mockResolvedValue({
      id: 'agendamento-1',
      clienteId: 'cliente-1',
      cliente: { nome: 'Marina', telefone: '5511970000101' },
      dentista: null,
      conversaId: 'conversa-1',
      inicioEm: '2026-08-19T13:00:00.000Z',
      duracaoMinutos: 30,
      status: 'AGENDADO',
      procedimento: 'Implante',
      observacao: null,
    });
  });

  it('avisa quando o paciente nao tem consulta marcada', async () => {
    montar();

    expect(
      await screen.findByText('Nenhum horário marcado.'),
    ).toBeInTheDocument();
  });

  it('lista as consultas ja marcadas do paciente', async () => {
    listarAgenda.mockResolvedValue([
      {
        id: 'a1',
        clienteId: 'cliente-1',
        cliente: { nome: 'Marina', telefone: '5511970000101' },
        dentista: { id: 'd1', nome: 'Dra. Silva', especialidade: null },
        conversaId: 'conversa-1',
        inicioEm: '2026-08-19T13:00:00.000Z',
        duracaoMinutos: 30,
        status: 'AGENDADO',
        procedimento: null,
        observacao: null,
      },
    ]);

    montar();

    expect(await screen.findByText(/Dra\. Silva/)).toBeInTheDocument();
  });

  it('nao mostra consulta ja atendida como proxima', async () => {
    listarAgenda.mockResolvedValue([
      {
        id: 'a1',
        clienteId: 'cliente-1',
        cliente: { nome: 'Marina', telefone: '5511970000101' },
        dentista: null,
        conversaId: 'conversa-1',
        inicioEm: '2026-08-10T13:00:00.000Z',
        duracaoMinutos: 30,
        status: 'ATENDIDO',
        procedimento: null,
        observacao: null,
      },
    ]);

    montar();

    expect(
      await screen.findByText('Nenhum horário marcado.'),
    ).toBeInTheDocument();
  });

  it('sugere o tratamento da triagem como procedimento', async () => {
    montar('Ortodontia');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Marcar horário' }),
    );

    expect(screen.getByLabelText('Serviço')).toHaveValue('Ortodontia');
  });

  it('marca a consulta com data, dentista e procedimento', async () => {
    montar();

    await userEvent.click(
      await screen.findByRole('button', { name: 'Marcar horário' }),
    );
    await userEvent.type(
      screen.getByLabelText('Data e hora'),
      '2026-08-19T10:00',
    );
    await waitFor(() =>
      expect(screen.getByLabelText('Profissional')).toBeInTheDocument(),
    );
    await userEvent.selectOptions(screen.getByLabelText('Profissional'), 'd1');
    await userEvent.click(screen.getByRole('button', { name: 'Marcar' }));

    expect(criarAgendamento).toHaveBeenCalledWith(
      expect.objectContaining({
        clienteId: 'cliente-1',
        conversaId: 'conversa-1',
        dentistaId: 'd1',
        procedimento: 'Implante',
      }),
    );
  });

  it('marcar sem escolher data fica bloqueado', async () => {
    montar();

    await userEvent.click(
      await screen.findByRole('button', { name: 'Marcar horário' }),
    );

    expect(screen.getByRole('button', { name: 'Marcar' })).toBeDisabled();
  });

  it('mostra o conflito de horario devolvido pelo servidor', async () => {
    criarAgendamento.mockRejectedValue(
      new Error('O profissional ja tem horario marcado as 19/08 10:00'),
    );
    montar();

    await userEvent.click(
      await screen.findByRole('button', { name: 'Marcar horário' }),
    );
    await userEvent.type(
      screen.getByLabelText('Data e hora'),
      '2026-08-19T10:00',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Marcar' }));

    expect(
      await screen.findByText(/O profissional ja tem horario marcado/),
    ).toBeInTheDocument();
  });
});
