import {
  PapelUsuario,
  RemetenteMensagem,
  StatusAgendamento,
} from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { MetricasService } from './metricas.service';

const CLINICA = 'clinica-1';

const supervisora: UsuarioAutenticado = {
  id: 'usuario-1',
  clinicaId: CLINICA,
  papel: PapelUsuario.SUPERVISOR,
  email: 'sup@clinica.local',
};

const periodo = {
  de: new Date('2026-08-01T00:00:00.000Z'),
  ate: new Date('2026-08-31T23:59:59.000Z'),
};

describe('MetricasService (ETP12)', () => {
  const cliente = { count: jest.fn(), groupBy: jest.fn(), findMany: jest.fn() };
  const campanha = { findMany: jest.fn() };
  const conversa = { findMany: jest.fn() };
  const mensagem = { groupBy: jest.fn() };
  const agendamento = { groupBy: jest.fn(), findMany: jest.fn() };
  const usuario = { findMany: jest.fn() };
  const dentista = { findMany: jest.fn() };
  const escopado = {
    cliente,
    campanha,
    conversa,
    mensagem,
    agendamento,
    usuario,
    dentista,
  };
  const clinica = { findUnique: jest.fn() };
  const prisma = { paraClinica: jest.fn(() => escopado), clinica };

  let service: MetricasService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.paraClinica.mockReturnValue(escopado);

    cliente.count.mockResolvedValue(0);
    cliente.groupBy.mockResolvedValue([]);
    cliente.findMany.mockResolvedValue([]);
    campanha.findMany.mockResolvedValue([]);
    conversa.findMany.mockResolvedValue([]);
    mensagem.groupBy.mockResolvedValue([]);
    agendamento.groupBy.mockResolvedValue([]);
    agendamento.findMany.mockResolvedValue([]);
    usuario.findMany.mockResolvedValue([]);
    dentista.findMany.mockResolvedValue([]);
    // Sem configuracao: horario padrao (seg-sex 08-18, sab 08-12), Sao Paulo.
    clinica.findUnique.mockResolvedValue({
      horarioAtendimento: null,
      fusoHorario: 'America/Sao_Paulo',
      feriados: null,
    });

    service = new MetricasService(prisma as unknown as PrismaService);
  });

  it('le tudo pelo cliente escopado na clinica do token', async () => {
    await service.painel(supervisora, periodo);

    expect(prisma.paraClinica).toHaveBeenCalledWith(CLINICA);
  });

  describe('leads (ETP12)', () => {
    it('conta os clientes criados no periodo e agrupa por campanha', async () => {
      cliente.count.mockResolvedValue(12);
      cliente.groupBy.mockResolvedValue([
        { campanhaId: 'camp-1', _count: { _all: 8 } },
        { campanhaId: null, _count: { _all: 4 } },
      ]);
      // O mesmo mock atende as duas leituras de campanha (nomes dos leads e o
      // bloco de ROI), entao carrega os campos das duas.
      campanha.findMany.mockResolvedValue([
        {
          id: 'camp-1',
          nome: 'Implante agosto',
          investimento: null,
          _count: { clientes: 8 },
        },
      ]);

      const metricas = await service.painel(supervisora, periodo);

      expect(cliente.count).toHaveBeenCalledWith({
        where: {
          criadoEm: { gte: periodo.de, lte: periodo.ate },
          importacaoId: null,
        },
      });
      expect(metricas.leads.recebidos).toBe(12);
      expect(metricas.leads.porCampanha).toEqual([
        { rotulo: 'Implante agosto', total: 8 },
        { rotulo: 'Sem campanha', total: 4 },
      ]);
    });

    it('cidade informada vence o DDD, e o DDD preenche o resto', async () => {
      cliente.findMany.mockResolvedValue([
        { cidade: 'Santo André', telefone: '5511970000101' },
        { cidade: null, telefone: '5511970000102' },
        { cidade: null, telefone: '5511970000103' },
        { cidade: 'São Paulo', telefone: '5511970000104' },
      ]);

      const metricas = await service.painel(supervisora, periodo);

      expect(metricas.leads.porCidade).toEqual([
        { rotulo: 'São Paulo', total: 3, estimados: 2 },
        { rotulo: 'Santo André', total: 1, estimados: 0 },
      ]);
    });

    it('numero sem DDD reconhecivel entra como nao informada', async () => {
      cliente.findMany.mockResolvedValue([
        { cidade: null, telefone: '351912345678' },
      ]);

      const metricas = await service.painel(supervisora, periodo);

      expect(metricas.leads.porCidade).toEqual([
        { rotulo: 'Não informada', total: 1, estimados: 0 },
      ]);
    });
  });

  describe('atendimento (ETP12)', () => {
    // Segunda, 10/08/2026, 09:00 em Sao Paulo.
    const escalada = new Date('2026-08-10T12:00:00.000Z');

    beforeEach(() => {
      conversa.findMany.mockResolvedValue([
        { id: 'c1', escaladaEm: escalada },
        { id: 'c2', escaladaEm: escalada },
        { id: 'c3', escaladaEm: escalada },
      ]);
      mensagem.groupBy.mockResolvedValue([
        { conversaId: 'c1', _min: { enviadaEm: new Date('2026-08-10T12:05:00.000Z') } },
        { conversaId: 'c2', _min: { enviadaEm: new Date('2026-08-10T12:15:00.000Z') } },
      ]);
    });

    it('mede so a resposta do atendente, nunca a do bot', async () => {
      await service.painel(supervisora, periodo);

      expect(mensagem.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            remetente: RemetenteMensagem.ATENDENTE,
          }),
        }),
      );
    });

    it('conta so as conversas que pediram gente no periodo (Lote 2)', async () => {
      await service.painel(supervisora, periodo);

      // Com o bot, ou encerrada por ele, a conversa nao tem escaladaEm.
      expect(conversa.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { escaladaEm: { gte: periodo.de, lte: periodo.ate } },
        }),
      );
    });

    it('taxa de resposta e media de primeira resposta', async () => {
      const metricas = await service.painel(supervisora, periodo);

      expect(metricas.atendimento.conversasComHumano).toBe(3);
      expect(metricas.atendimento.conversasRespondidas).toBe(2);
      expect(metricas.atendimento.taxaDeResposta).toBeCloseTo(2 / 3);
      // (5 min + 15 min) / 2
      expect(metricas.atendimento.tempoMedioPrimeiraRespostaMin).toBe(10);
      expect(metricas.atendimento.conversasNaMedia).toBe(2);
    });

    it('mede em minutos de expediente: a noite nao conta (Lote 2)', async () => {
      // Sexta 14/08 17:55 em SP; resposta segunda 17/08 08:05.
      conversa.findMany.mockResolvedValue([
        { id: 'c1', escaladaEm: new Date('2026-08-14T20:55:00.000Z') },
      ]);
      mensagem.groupBy.mockResolvedValue([
        { conversaId: 'c1', _min: { enviadaEm: new Date('2026-08-17T11:05:00.000Z') } },
      ]);

      const metricas = await service.painel(supervisora, periodo);

      // 5 min na sexta + sabado das 08 as 12 + 5 min na segunda.
      expect(metricas.atendimento.tempoMedioPrimeiraRespostaMin).toBe(
        5 + 4 * 60 + 5,
      );
    });

    it('respondidas no prazo contam a que nunca foi respondida (Lote 2)', async () => {
      // c1 em 5 min, c2 em 15 min, c3 sem resposta ha dias: 1 de 3 no prazo.
      const metricas = await service.painel(
        supervisora,
        periodo,
        new Date('2026-08-20T12:00:00.000Z'),
      );

      expect(metricas.atendimento.prazoPrimeiraRespostaMin).toBe(10);
      expect(metricas.atendimento.respondidasNoPrazo).toBe(1);
      expect(metricas.atendimento.taxaNoPrazo).toBeCloseTo(1 / 3);
      expect(metricas.atendimento.aindaNoPrazo).toBe(0);
    });

    it('sem resposta mas dentro do prazo fica fora da conta', async () => {
      // 09:04, quatro minutos depois da escalada.
      const metricas = await service.painel(
        supervisora,
        periodo,
        new Date('2026-08-10T12:04:00.000Z'),
      );

      expect(metricas.atendimento.aindaNoPrazo).toBe(1);
      expect(metricas.atendimento.taxaNoPrazo).toBeCloseTo(1 / 2);
    });

    it('periodo sem conversa nao inventa taxa', async () => {
      conversa.findMany.mockResolvedValue([]);

      const metricas = await service.painel(supervisora, periodo);

      expect(metricas.atendimento.taxaDeResposta).toBeNull();
      expect(metricas.atendimento.tempoMedioPrimeiraRespostaMin).toBeNull();
      expect(mensagem.groupBy).not.toHaveBeenCalled();
    });
  });

  describe('agenda (ETP12)', () => {
    beforeEach(() => {
      agendamento.groupBy.mockResolvedValue([
        { status: StatusAgendamento.ATENDIDO, _count: { _all: 6 } },
        { status: StatusAgendamento.FALTOU, _count: { _all: 2 } },
        { status: StatusAgendamento.AGENDADO, _count: { _all: 5 } },
        { status: StatusAgendamento.CANCELADO, _count: { _all: 1 } },
      ]);
    });

    it('filtra pelo horario da consulta, nao pela data em que foi marcada', async () => {
      await service.painel(supervisora, periodo);

      expect(agendamento.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { inicioEm: { gte: periodo.de, lte: periodo.ate } },
        }),
      );
    });

    it('comparecimento sai sobre o que ja teve desfecho', async () => {
      const metricas = await service.painel(supervisora, periodo);

      expect(metricas.agenda.agendamentos).toBe(14);
      expect(metricas.agenda.compareceram).toBe(6);
      expect(metricas.agenda.faltaram).toBe(2);
      // 6 de 8 decididas — as 5 ainda agendadas nao entram no denominador.
      expect(metricas.agenda.taxaDeComparecimento).toBeCloseTo(0.75);
    });
  });

  describe('conversoes (ETP12)', () => {
    it('mostra marcadas e comparecidas por atendente', async () => {
      agendamento.groupBy.mockImplementation(
        async ({ by }: { by: string[] }) => {
          if (by.includes('criadoPorId')) {
            return [
              {
                criadoPorId: 'ana',
                status: StatusAgendamento.ATENDIDO,
                _count: { _all: 4 },
              },
              {
                criadoPorId: 'ana',
                status: StatusAgendamento.FALTOU,
                _count: { _all: 1 },
              },
              {
                criadoPorId: null,
                status: StatusAgendamento.AGENDADO,
                _count: { _all: 2 },
              },
            ];
          }

          if (by.includes('dentistaId')) {
            return [
              {
                dentistaId: 'd1',
                status: StatusAgendamento.ATENDIDO,
                _count: { _all: 3 },
              },
              {
                dentistaId: 'd1',
                status: StatusAgendamento.FALTOU,
                _count: { _all: 1 },
              },
            ];
          }

          return [];
        },
      );
      usuario.findMany.mockResolvedValue([{ id: 'ana', nome: 'Ana' }]);
      dentista.findMany.mockResolvedValue([{ id: 'd1', nome: 'Dra. Silva' }]);

      const metricas = await service.painel(supervisora, periodo);

      expect(metricas.conversoes.porAtendente[0]).toEqual({
        usuarioId: 'ana',
        nome: 'Ana',
        marcadas: 5,
        compareceram: 4,
        faltaram: 1,
      });
      expect(metricas.conversoes.porAtendente[1].nome).toBe('Sem atendente');
      expect(metricas.conversoes.porDentista[0]).toEqual({
        dentistaId: 'd1',
        nome: 'Dra. Silva',
        atendidas: 3,
        faltas: 1,
      });
    });
  });

  describe('campanhas (ETP12)', () => {
    beforeEach(() => {
      campanha.findMany.mockResolvedValue([
        {
          id: 'camp-1',
          nome: 'Implante agosto',
          investimento: 1000,
          _count: { clientes: 20 },
        },
        {
          id: 'camp-2',
          nome: 'Orgânico',
          investimento: null,
          _count: { clientes: 7 },
        },
      ]);
      agendamento.findMany.mockResolvedValue([
        { valor: 1500, cliente: { campanhaId: 'camp-1' } },
        { valor: 900, cliente: { campanhaId: 'camp-1' } },
        { valor: 300, cliente: { campanhaId: 'camp-2' } },
        { valor: 500, cliente: { campanhaId: null } },
      ]);
    });

    it('conta receita so de consulta atendida com valor informado', async () => {
      await service.painel(supervisora, periodo);

      expect(agendamento.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            status: StatusAgendamento.ATENDIDO,
            valor: { not: null },
          },
        }),
      );
    });

    it('calcula o ROI sobre o investimento informado', async () => {
      const metricas = await service.painel(supervisora, periodo);
      const paga = metricas.campanhas.find((c) => c.campanhaId === 'camp-1')!;

      expect(paga.receita).toBe(2400);
      expect(paga.investimento).toBe(1000);
      // (2400 - 1000) / 1000
      expect(paga.roi).toBeCloseTo(1.4);
    });

    it('campanha sem investimento informado nao inventa ROI', async () => {
      const metricas = await service.painel(supervisora, periodo);
      const organica = metricas.campanhas.find(
        (c) => c.campanhaId === 'camp-2',
      )!;

      expect(organica.receita).toBe(300);
      expect(organica.roi).toBeNull();
    });

    it('ignora o filtro de periodo, porque o investimento e acumulado', async () => {
      await service.painel(supervisora, periodo);

      const chamada = agendamento.findMany.mock.calls[0][0] as {
        where: Record<string, unknown>;
      };

      expect(chamada.where).not.toHaveProperty('inicioEm');
    });
  });
});
