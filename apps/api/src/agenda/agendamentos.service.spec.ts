import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  PapelUsuario,
  RemetenteMensagem,
  StatusAgendamento,
  StatusEntrega,
  StatusFunil,
} from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import {
  AgendamentosService,
  DURACAO_PADRAO_MINUTOS,
  rotuloDoStatus,
} from './agendamentos.service';

const CLINICA = 'clinica-1';
const CLIENTE = 'cliente-1';
const DENTISTA = 'dentista-1';

const ana: UsuarioAutenticado = {
  id: 'usuario-1',
  clinicaId: CLINICA,
  papel: PapelUsuario.ATENDENTE,
  email: 'ana@clinica.local',
};

const AMANHA = new Date('2026-08-19T13:00:00.000Z');

function agendamentoBase(parcial: Record<string, unknown> = {}) {
  return {
    id: 'agendamento-1',
    clienteId: CLIENTE,
    dentistaId: DENTISTA,
    conversaId: 'conversa-1',
    inicioEm: AMANHA,
    duracaoMinutos: 30,
    status: StatusAgendamento.AGENDADO,
    procedimento: 'Implante',
    observacao: null,
    cliente: { nome: 'Marina', telefone: '5511970000101' },
    dentista: { id: DENTISTA, nome: 'Dra. Silva', especialidade: 'Implantes' },
    ...parcial,
  };
}

describe('AgendamentosService', () => {
  const agendamento = {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    findUniqueOrThrow: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  };
  const cliente = { findUnique: jest.fn(), update: jest.fn() };
  const dentista = { findFirst: jest.fn() };
  const conversa = { findFirst: jest.fn() };
  const mensagem = { create: jest.fn() };
  const escopado = { agendamento, cliente, dentista, conversa, mensagem };
  const prisma = { paraClinica: jest.fn(() => escopado) };
  const realtime = { broadcastParaClinica: jest.fn() };

  let service: AgendamentosService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.paraClinica.mockReturnValue(escopado);
    agendamento.findMany.mockResolvedValue([]);
    agendamento.findUnique.mockResolvedValue(agendamentoBase());
    agendamento.findUniqueOrThrow.mockResolvedValue(agendamentoBase());
    agendamento.create.mockResolvedValue(agendamentoBase());
    agendamento.update.mockResolvedValue(agendamentoBase());
    cliente.findUnique.mockResolvedValue({
      id: CLIENTE,
      nome: 'Marina',
      telefone: '5511970000101',
    });
    cliente.update.mockResolvedValue({});
    dentista.findFirst.mockResolvedValue({ id: DENTISTA });
    conversa.findFirst.mockResolvedValue({ id: 'conversa-1' });
    mensagem.create.mockResolvedValue({ id: 'nota-1' });

    service = new AgendamentosService(
      prisma as unknown as PrismaService,
      realtime as unknown as RealtimeGateway,
    );
  });

  describe('criar', () => {
    it('marca a consulta com a duracao padrao quando nao informada', async () => {
      await service.criar(ana, { clienteId: CLIENTE, inicioEm: AMANHA });

      expect(agendamento.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            clinicaId: CLINICA,
            clienteId: CLIENTE,
            inicioEm: AMANHA,
            duracaoMinutos: DURACAO_PADRAO_MINUTOS,
            criadoPorId: ana.id,
          }),
        }),
      );
    });

    it('leva o cliente para a coluna Agendado do kanban (ETP1 -> ETP7)', async () => {
      await service.criar(ana, { clienteId: CLIENTE, inicioEm: AMANHA });

      expect(cliente.update).toHaveBeenCalledWith({
        where: { id: CLIENTE },
        data: { statusFunil: StatusFunil.AGENDADO },
      });
    });

    it('registra a marcacao no historico da conversa', async () => {
      await service.criar(ana, {
        clienteId: CLIENTE,
        inicioEm: AMANHA,
        dentistaId: DENTISTA,
      });

      expect(mensagem.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            remetente: RemetenteMensagem.SISTEMA,
            statusEntrega: StatusEntrega.INTERNA,
            texto: expect.stringContaining('Consulta marcada para'),
          }),
        }),
      );
    });

    it('recusa dentista inexistente ou inativo', async () => {
      dentista.findFirst.mockResolvedValue(null);

      await expect(
        service.criar(ana, {
          clienteId: CLIENTE,
          inicioEm: AMANHA,
          dentistaId: 'outro',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(agendamento.create).not.toHaveBeenCalled();
    });

    it('recusa cliente inexistente', async () => {
      cliente.findUnique.mockResolvedValue(null);

      await expect(
        service.criar(ana, { clienteId: CLIENTE, inicioEm: AMANHA }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('recusa horario que colide com outra consulta do mesmo dentista', async () => {
      agendamento.findMany.mockResolvedValue([
        {
          id: 'outro',
          inicioEm: new Date('2026-08-19T13:15:00.000Z'),
          duracaoMinutos: 30,
        },
      ]);

      await expect(
        service.criar(ana, {
          clienteId: CLIENTE,
          inicioEm: AMANHA,
          dentistaId: DENTISTA,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('aceita consulta encostada na anterior, sem sobrepor', async () => {
      agendamento.findMany.mockResolvedValue([
        {
          id: 'outro',
          inicioEm: new Date('2026-08-19T12:30:00.000Z'),
          duracaoMinutos: 30,
        },
      ]);

      await expect(
        service.criar(ana, {
          clienteId: CLIENTE,
          inicioEm: AMANHA,
          dentistaId: DENTISTA,
        }),
      ).resolves.toBeDefined();
    });

    it('sem dentista escolhido nao ha agenda para conflitar', async () => {
      await service.criar(ana, { clienteId: CLIENTE, inicioEm: AMANHA });

      expect(agendamento.findMany).not.toHaveBeenCalled();
    });
  });

  describe('registrar comparecimento (ETP1)', () => {
    it('paciente compareceu leva o cliente para Concluido', async () => {
      await service.registrarStatus(ana, 'agendamento-1', StatusAgendamento.ATENDIDO);

      expect(cliente.update).toHaveBeenCalledWith({
        where: { id: CLIENTE },
        data: { statusFunil: StatusFunil.CONCLUIDO },
      });
    });

    it('paciente faltou leva para Faltou, de onde a ETP14 parte', async () => {
      await service.registrarStatus(ana, 'agendamento-1', StatusAgendamento.FALTOU);

      expect(cliente.update).toHaveBeenCalledWith({
        where: { id: CLIENTE },
        data: { statusFunil: StatusFunil.FALTOU },
      });
    });

    it('cancelar devolve o cliente para Em Atendimento, e nao para Perdido', async () => {
      await service.registrarStatus(ana, 'agendamento-1', StatusAgendamento.CANCELADO);

      expect(cliente.update).toHaveBeenCalledWith({
        where: { id: CLIENTE },
        data: { statusFunil: StatusFunil.EM_ATENDIMENTO },
      });
    });

    it('confirmar presenca nao mexe no funil', async () => {
      await service.registrarStatus(ana, 'agendamento-1', StatusAgendamento.CONFIRMADO);

      expect(agendamento.update).toHaveBeenCalled();
      expect(cliente.update).not.toHaveBeenCalled();
    });

    it('repetir o mesmo status nao gera nota nem escrita', async () => {
      await service.registrarStatus(ana, 'agendamento-1', StatusAgendamento.AGENDADO);

      expect(agendamento.update).not.toHaveBeenCalled();
      expect(mensagem.create).not.toHaveBeenCalled();
    });

    it('explica o desfecho no historico', async () => {
      await service.registrarStatus(ana, 'agendamento-1', StatusAgendamento.FALTOU);

      expect(mensagem.create.mock.calls[0][0].data.texto).toContain(
        'paciente faltou',
      );
    });
  });

  describe('reagendar (ETP1)', () => {
    it('novo horario devolve a consulta para AGENDADO', async () => {
      agendamento.findUnique.mockResolvedValue(
        agendamentoBase({ status: StatusAgendamento.FALTOU }),
      );
      const novoHorario = new Date('2026-08-26T13:00:00.000Z');

      await service.reagendar(ana, 'agendamento-1', { inicioEm: novoHorario });

      expect(agendamento.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            inicioEm: novoHorario,
            status: StatusAgendamento.AGENDADO,
            lembreteEnviadoEm: null,
            followupFaltaEm: null,
          }),
        }),
      );
      expect(cliente.update).toHaveBeenCalledWith({
        where: { id: CLIENTE },
        data: { statusFunil: StatusFunil.AGENDADO },
      });
    });

    it('registra a remarcacao com os dois horarios', async () => {
      await service.reagendar(ana, 'agendamento-1', {
        inicioEm: new Date('2026-08-26T13:00:00.000Z'),
      });

      expect(mensagem.create.mock.calls[0][0].data.texto).toContain(
        'Consulta remarcada de',
      );
    });

    it('mudar so a observacao nao mexe no status nem no funil', async () => {
      await service.reagendar(ana, 'agendamento-1', {
        observacao: 'paciente pediu manha',
      });

      expect(agendamento.update.mock.calls[0][0].data.status).toBeUndefined();
      expect(cliente.update).not.toHaveBeenCalled();
      expect(mensagem.create).not.toHaveBeenCalled();
    });

    it('consulta ja atendida nao e remarcada', async () => {
      agendamento.findUnique.mockResolvedValue(
        agendamentoBase({ status: StatusAgendamento.ATENDIDO }),
      );

      await expect(
        service.reagendar(ana, 'agendamento-1', { inicioEm: AMANHA }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('o proprio agendamento nao conta como conflito de horario', async () => {
      agendamento.findMany.mockResolvedValue([]);

      await service.reagendar(ana, 'agendamento-1', {
        inicioEm: new Date('2026-08-19T14:00:00.000Z'),
      });

      expect(agendamento.findMany.mock.calls[0][0].where.id).toEqual({
        not: 'agendamento-1',
      });
    });

    it('agendamento inexistente devolve 404', async () => {
      agendamento.findUnique.mockResolvedValue(null);

      await expect(
        service.reagendar(ana, 'agendamento-1', { inicioEm: AMANHA }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('listar', () => {
    it('filtra por periodo, dentista e status', async () => {
      const de = new Date('2026-08-19T00:00:00.000Z');
      const ate = new Date('2026-08-20T00:00:00.000Z');

      await service.listar(ana, {
        de,
        ate,
        dentistaId: DENTISTA,
        status: StatusAgendamento.AGENDADO,
      });

      expect(agendamento.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            inicioEm: { gte: de, lte: ate },
            dentistaId: DENTISTA,
            status: StatusAgendamento.AGENDADO,
          },
          orderBy: { inicioEm: 'asc' },
        }),
      );
    });

    it('devolve a agenda com paciente e dentista resolvidos', async () => {
      agendamento.findMany.mockResolvedValue([agendamentoBase()]);

      const [item] = await service.listar(ana);

      expect(item).toMatchObject({
        id: 'agendamento-1',
        cliente: { nome: 'Marina' },
        dentista: { nome: 'Dra. Silva' },
        procedimento: 'Implante',
      });
    });

    it('agendamento sem dentista vem com dentista nulo', async () => {
      agendamento.findMany.mockResolvedValue([agendamentoBase({ dentista: null })]);

      const [item] = await service.listar(ana);

      expect(item.dentista).toBeNull();
    });
  });

  it('nota vai para o vazio quando o paciente nao tem conversa aberta', async () => {
    conversa.findFirst.mockResolvedValue(null);

    await service.criar(ana, { clienteId: CLIENTE, inicioEm: AMANHA });

    expect(mensagem.create).not.toHaveBeenCalled();
    expect(agendamento.create).toHaveBeenCalled();
  });

  it('usa o cliente Prisma escopado na clinica', async () => {
    await service.listar(ana);

    expect(prisma.paraClinica).toHaveBeenCalledWith(CLINICA);
  });
});

describe('rotuloDoStatus', () => {
  it('descreve o desfecho em portugues, para a nota do historico', () => {
    expect(rotuloDoStatus(StatusAgendamento.ATENDIDO)).toBe('paciente compareceu');
    expect(rotuloDoStatus(StatusAgendamento.FALTOU)).toBe('paciente faltou');
    expect(rotuloDoStatus(StatusAgendamento.CANCELADO)).toBe('cancelada');
  });
});
