import { BadRequestException } from '@nestjs/common';
import {
  MotivoPerda,
  PapelUsuario,
  RemetenteMensagem,
  StatusFunil,
} from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { MetricasService } from './metricas.service';
import { ResumoDoDiaService } from './resumo-do-dia.service';

const CLINICA = 'clinica-1';

const supervisora: UsuarioAutenticado = {
  id: 'usuario-9',
  clinicaId: CLINICA,
  papel: PapelUsuario.SUPERVISOR,
  email: 'bia@clinica.local',
};

// Terca, 18/08/2026, 12:00 em Sao Paulo.
const AGORA = new Date('2026-08-18T15:00:00.000Z');

const atendimento = {
  conversasComHumano: 4,
  conversasRespondidas: 3,
  taxaDeResposta: 0.75,
  tempoMedioPrimeiraRespostaMin: 6,
  conversasNaMedia: 3,
  prazoPrimeiraRespostaMin: 10,
  respondidasNoPrazo: 2,
  taxaNoPrazo: 0.5,
  aindaNoPrazo: 0,
};

const agenda = {
  agendamentos: 5,
  compareceram: 3,
  faltaram: 1,
  cancelados: 1,
  taxaDeComparecimento: 0.75,
};

describe('ResumoDoDiaService', () => {
  const mensagem = { groupBy: jest.fn() };
  const cliente = { groupBy: jest.fn(), count: jest.fn() };
  const conversa = { aggregate: jest.fn() };
  const usuario = { findMany: jest.fn() };
  const escopado = { mensagem, cliente, conversa, usuario };
  const prisma = {
    paraClinica: jest.fn(() => escopado),
    clinica: { findUnique: jest.fn() },
  };
  const metricas = { doPeriodo: jest.fn() };
  let service: ResumoDoDiaService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.paraClinica.mockReturnValue(escopado);
    prisma.clinica.findUnique.mockResolvedValue({
      fusoHorario: 'America/Sao_Paulo',
    });
    metricas.doPeriodo.mockResolvedValue({
      leads: { recebidos: 7, porCampanha: [], porCidade: [] },
      atendimento,
      agenda,
    });
    mensagem.groupBy.mockResolvedValue([]);
    cliente.groupBy.mockResolvedValue([]);
    cliente.count.mockResolvedValue(0);
    conversa.aggregate.mockResolvedValue({
      _count: { _all: 0 },
      _min: { esperaDesde: null },
    });
    usuario.findMany.mockResolvedValue([]);

    service = new ResumoDoDiaService(
      prisma as unknown as PrismaService,
      metricas as unknown as MetricasService,
    );
  });

  it('sem dia, resume o dia de ontem no calendario da clinica', async () => {
    const resumo = await service.doDia(supervisora, undefined, AGORA);

    expect(resumo.dia).toBe('2026-08-17');
    expect(resumo.parcial).toBe(false);
    // Meia-noite em Sao Paulo e 03:00 em UTC.
    expect(resumo.periodo).toEqual({
      de: new Date('2026-08-17T03:00:00.000Z'),
      ate: new Date('2026-08-18T02:59:59.999Z'),
    });
    expect(metricas.doPeriodo).toHaveBeenCalledWith(
      CLINICA,
      resumo.periodo,
      AGORA,
    );
  });

  it('o dia de hoje vai ate agora e avisa que e parcial', async () => {
    const resumo = await service.doDia(supervisora, '2026-08-18', AGORA);

    expect(resumo.parcial).toBe(true);
    expect(resumo.periodo).toEqual({
      de: new Date('2026-08-18T03:00:00.000Z'),
      ate: AGORA,
    });
  });

  it('"hoje" e o dia da clinica, mesmo quando o UTC ja virou', async () => {
    // 22:30 de terca em Sao Paulo = 01:30 de quarta em UTC.
    const noite = new Date('2026-08-19T01:30:00.000Z');

    const resumo = await service.doDia(supervisora, 'hoje', noite);

    expect(resumo.dia).toBe('2026-08-18');
    expect(resumo.parcial).toBe(true);
  });

  it('segue o fuso da clinica, e nao o do servidor', async () => {
    prisma.clinica.findUnique.mockResolvedValue({
      fusoHorario: 'America/Manaus',
    });

    const resumo = await service.doDia(supervisora, '2026-08-17', AGORA);

    expect(resumo.periodo.de).toEqual(new Date('2026-08-17T04:00:00.000Z'));
  });

  it('recusa dia que ainda nao comecou e dia que nao existe', async () => {
    await expect(
      service.doDia(supervisora, '2026-08-19', AGORA),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.doDia(supervisora, '2026-02-30', AGORA),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('repassa os numeros do dashboard, para os dois nao divergirem', async () => {
    const resumo = await service.doDia(supervisora, undefined, AGORA);

    expect(resumo.leadsNovos).toBe(7);
    expect(resumo.atendimento).toBe(atendimento);
    expect(resumo.agenda).toBe(agenda);
  });

  it('soma respostas e conversas por pessoa, de quem mais respondeu', async () => {
    mensagem.groupBy.mockResolvedValue([
      { usuarioId: 'ana', conversaId: 'c1', _count: { _all: 3 } },
      { usuarioId: 'ana', conversaId: 'c2', _count: { _all: 1 } },
      { usuarioId: 'rui', conversaId: 'c3', _count: { _all: 6 } },
      { usuarioId: 'ex', conversaId: 'c4', _count: { _all: 1 } },
    ]);
    usuario.findMany.mockResolvedValue([
      { id: 'ana', nome: 'Ana' },
      { id: 'rui', nome: 'Rui' },
    ]);

    const resumo = await service.doDia(supervisora, undefined, AGORA);

    expect(resumo.equipe).toEqual([
      { usuarioId: 'rui', nome: 'Rui', respostas: 6, conversas: 1 },
      { usuarioId: 'ana', nome: 'Ana', respostas: 4, conversas: 2 },
      { usuarioId: 'ex', nome: 'Usuário removido', respostas: 1, conversas: 1 },
    ]);
    expect(mensagem.groupBy.mock.calls[0][0].where).toMatchObject({
      remetente: RemetenteMensagem.ATENDENTE,
      enviadaEm: {
        gte: new Date('2026-08-17T03:00:00.000Z'),
        lte: new Date('2026-08-18T02:59:59.999Z'),
      },
    });
  });

  it('perdas do dia por motivo, da mais comum para a menos', async () => {
    cliente.groupBy.mockResolvedValue([
      { motivoPerda: MotivoPerda.OUTRA_CLINICA, _count: { _all: 1 } },
      { motivoPerda: MotivoPerda.PRECO, _count: { _all: 3 } },
    ]);

    const resumo = await service.doDia(supervisora, undefined, AGORA);

    expect(resumo.perdas).toEqual({
      total: 4,
      porMotivo: [
        { motivo: MotivoPerda.PRECO, total: 3 },
        { motivo: MotivoPerda.OUTRA_CLINICA, total: 1 },
      ],
    });
    expect(cliente.groupBy.mock.calls[0][0].where).toMatchObject({
      statusFunil: StatusFunil.PERDIDO,
    });
  });

  it('orcamentos abertos e os que ja deviam ter sido retomados', async () => {
    cliente.count.mockResolvedValueOnce(9).mockResolvedValueOnce(2);

    const resumo = await service.doDia(supervisora, undefined, AGORA);

    expect(resumo.orcamentos).toEqual({ abertos: 9, paraRetomar: 2 });
    expect(cliente.count.mock.calls[1][0].where).toEqual({
      statusFunil: StatusFunil.ORCAMENTO,
      retomarEm: { lte: new Date('2026-08-17T00:00:00.000Z') },
    });
  });

  it('mostra quem esta esperando agora, e desde quando', async () => {
    const desde = new Date('2026-08-18T13:10:00.000Z');
    conversa.aggregate.mockResolvedValue({
      _count: { _all: 3 },
      _min: { esperaDesde: desde },
    });

    const resumo = await service.doDia(supervisora, undefined, AGORA);

    expect(resumo.esperandoAgora).toEqual({ conversas: 3, desde });
  });

  it('le tudo pelo cliente escopado na clinica de quem pediu', async () => {
    await service.doDia(supervisora, undefined, AGORA);

    expect(prisma.paraClinica).toHaveBeenCalled();
    for (const chamada of prisma.paraClinica.mock.calls) {
      expect(chamada).toEqual([CLINICA]);
    }
  });
});
