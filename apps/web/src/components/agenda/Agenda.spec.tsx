import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgendamentoDoPainel } from '../../types';
import { Agenda, hojeISO, limitesDoDia } from './Agenda';

const {
  listarAgenda,
  listarDentistas,
  registrarStatusDaConsulta,
  reagendar,
  criarDentista,
} = vi.hoisted(() => ({
  listarAgenda: vi.fn(),
  listarDentistas: vi.fn(),
  registrarStatusDaConsulta: vi.fn(),
  reagendar: vi.fn(),
  criarDentista: vi.fn(),
}));

vi.mock('../../lib/api', () => ({
  listarAgenda,
  listarDentistas,
  registrarStatusDaConsulta,
  reagendar,
  criarDentista,
}));

vi.mock('../../contexts/RealtimeContext', () => ({
  useEventoRealtime: vi.fn(),
}));

const consulta: AgendamentoDoPainel = {
  id: 'agendamento-1',
  clienteId: 'cliente-1',
  cliente: { nome: 'Marina Alves', telefone: '5511970000101' },
  dentista: { id: 'd1', nome: 'Dra. Silva', especialidade: 'Implantes' },
  conversaId: 'conversa-1',
  inicioEm: '2026-08-19T13:00:00.000Z',
  duracaoMinutos: 45,
  status: 'AGENDADO',
  procedimento: 'Implante',
  observacao: null,
  valor: null,
};

describe('Agenda', () => {
  beforeEach(() => {
    listarAgenda.mockResolvedValue([consulta]);
    listarDentistas.mockResolvedValue([
      { id: 'd1', nome: 'Dra. Silva', especialidade: 'Implantes', ativo: true, usuarioId: null },
    ]);
    registrarStatusDaConsulta.mockResolvedValue(consulta);
    reagendar.mockResolvedValue(consulta);
    criarDentista.mockResolvedValue({
      id: 'd2',
      nome: 'Dr. Souza',
      especialidade: null,
      ativo: true,
      usuarioId: null,
    });
  });

  it('mostra a consulta do dia com paciente, procedimento e dentista', async () => {
    render(<Agenda podeCadastrarDentista={false} aoAbrirConversa={vi.fn()} />);

    expect(await screen.findByText('Marina Alves')).toBeInTheDocument();
    expect(screen.getByText(/Implante · Dra\. Silva/)).toBeInTheDocument();
    expect(screen.getByText('45 min')).toBeInTheDocument();
    expect(screen.getByText('Agendado')).toBeInTheDocument();
  });

  it('registra o comparecimento do paciente (ETP1)', async () => {
    render(<Agenda podeCadastrarDentista={false} aoAbrirConversa={vi.fn()} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Compareceu' }));

    expect(registrarStatusDaConsulta).toHaveBeenCalledWith(
      'agendamento-1',
      'ATENDIDO',
    );
  });

  it('registra a falta, que e de onde a ETP14 parte', async () => {
    render(<Agenda podeCadastrarDentista={false} aoAbrirConversa={vi.fn()} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Faltou' }));

    expect(registrarStatusDaConsulta).toHaveBeenCalledWith(
      'agendamento-1',
      'FALTOU',
    );
  });

  it('adiar uma semana remarca para o mesmo horario sete dias depois', async () => {
    render(<Agenda podeCadastrarDentista={false} aoAbrirConversa={vi.fn()} />);

    await userEvent.click(await screen.findByRole('button', { name: '+1 semana' }));

    expect(reagendar).toHaveBeenCalledWith('agendamento-1', {
      inicioEm: '2026-08-26T13:00:00.000Z',
    });
  });

  it('mostra o motivo quando o servidor recusa a operacao', async () => {
    registrarStatusDaConsulta.mockRejectedValue(
      new Error('Agendamento nao encontrado'),
    );
    render(<Agenda podeCadastrarDentista={false} aoAbrirConversa={vi.fn()} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Compareceu' }));

    expect(
      await screen.findByText('Agendamento nao encontrado'),
    ).toBeInTheDocument();
  });

  it('abrir leva para a conversa do paciente', async () => {
    const aoAbrirConversa = vi.fn();
    render(
      <Agenda podeCadastrarDentista={false} aoAbrirConversa={aoAbrirConversa} />,
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Abrir' }));

    expect(aoAbrirConversa).toHaveBeenCalledWith('conversa-1');
  });

  it('filtra por dentista', async () => {
    render(<Agenda podeCadastrarDentista={false} aoAbrirConversa={vi.fn()} />);
    await screen.findByText('Marina Alves');

    await userEvent.selectOptions(screen.getByLabelText('Profissional'), 'd1');

    await waitFor(() =>
      expect(listarAgenda).toHaveBeenLastCalledWith(
        expect.objectContaining({ dentistaId: 'd1' }),
      ),
    );
  });

  it('avisa quando o dia esta livre', async () => {
    listarAgenda.mockResolvedValue([]);
    render(<Agenda podeCadastrarDentista={false} aoAbrirConversa={vi.fn()} />);

    expect(
      await screen.findByText('Nenhum horário marcado nesse dia.'),
    ).toBeInTheDocument();
  });

  it('so a supervisao cadastra dentista', async () => {
    const { rerender } = render(
      <Agenda podeCadastrarDentista={false} aoAbrirConversa={vi.fn()} />,
    );
    await screen.findByText('Marina Alves');

    expect(screen.queryByLabelText('Cadastrar profissional')).not.toBeInTheDocument();

    rerender(<Agenda podeCadastrarDentista aoAbrirConversa={vi.fn()} />);

    await userEvent.type(
      screen.getByLabelText('Cadastrar profissional'),
      'Dr. Souza',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Adicionar' }));

    expect(criarDentista).toHaveBeenCalledWith({ nome: 'Dr. Souza' });
  });
});

describe('limitesDoDia', () => {
  it('cobre o dia inteiro no fuso do navegador', () => {
    const { de, ate } = limitesDoDia('2026-08-19');

    expect(new Date(de).getDate()).toBe(19);
    expect(new Date(de).getHours()).toBe(0);
    expect(new Date(ate).getHours()).toBe(23);
  });

  it('hojeISO devolve a data local no formato do input', () => {
    expect(hojeISO()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
