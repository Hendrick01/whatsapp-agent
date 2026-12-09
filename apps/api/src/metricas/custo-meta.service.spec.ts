import { PapelUsuario } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { UsuarioAutenticado } from '../auth/auth.types';
import { CustoMetaConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import { CustoMetaService } from './custo-meta.service';

const CLINICA = 'clinica-1';

const supervisora: UsuarioAutenticado = {
  id: 'usuario-1',
  clinicaId: CLINICA,
  papel: PapelUsuario.SUPERVISOR,
  email: 'sup@clinica.local',
};

const periodo = {
  de: new Date('2026-11-01T03:00:00.000Z'),
  ate: new Date('2026-12-08T15:00:00.000Z'),
};
const AGORA = new Date('2026-12-08T15:00:00.000Z');

describe('CustoMetaService (Lote 1)', () => {
  const mensagem = { groupBy: jest.fn() };
  const clinica = { findUniqueOrThrow: jest.fn() };
  const prisma = {
    paraClinica: jest.fn(() => ({ mensagem })),
    clinica,
  };

  const criar = (custo: Partial<CustoMetaConfig> = {}) =>
    new CustoMetaService(
      prisma as unknown as PrismaService,
      {
        getOrThrow: () => ({
          precos: { utility: 0.035, marketing: 0.32 },
          alertaMensal: null,
          ...custo,
        }),
      } as unknown as ConfigService,
    );

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.paraClinica.mockReturnValue({ mensagem });
    clinica.findUniqueOrThrow.mockResolvedValue({
      fusoHorario: 'America/Sao_Paulo',
    });
    // Primeira consulta: o periodo. Segunda: o mes corrente.
    mensagem.groupBy
      .mockResolvedValueOnce([
        { cobrancaCategoria: 'utility', cobrada: true, _count: { _all: 1000 } },
        { cobrancaCategoria: 'service', cobrada: false, _count: { _all: 40 } },
      ])
      .mockResolvedValueOnce([
        { cobrancaCategoria: 'utility', cobrada: true, _count: { _all: 200 } },
      ]);
  });

  it('consulta so a clinica de quem pede, so o que tem cobranca', async () => {
    await criar().resumo(supervisora, periodo, AGORA);

    expect(prisma.paraClinica).toHaveBeenCalledWith(CLINICA);
    expect(mensagem.groupBy).toHaveBeenNthCalledWith(1, {
      by: ['cobrancaCategoria', 'cobrada'],
      where: {
        enviadaEm: { gte: periodo.de, lte: periodo.ate },
        cobrancaCategoria: { not: null },
        cobrada: { not: null },
      },
      _count: { _all: true },
    });
  });

  it('o mes corrente comeca a meia-noite do dia 1 no fuso da clinica', async () => {
    const custo = await criar().resumo(supervisora, periodo, AGORA);

    expect(mensagem.groupBy.mock.calls[1][0].where.enviadaEm).toEqual({
      gte: new Date('2026-12-01T03:00:00.000Z'),
      lte: AGORA,
    });
    expect(custo.mesAtual.de).toEqual(new Date('2026-12-01T03:00:00.000Z'));
  });

  it('devolve o custo do periodo e o do mes', async () => {
    const custo = await criar().resumo(supervisora, periodo, AGORA);

    expect(custo).toMatchObject({
      cobradas: 1000,
      gratuitas: 40,
      total: 35,
      mesAtual: { total: 7, limite: null, acimaDoLimite: false },
      precos: { utility: 0.035, marketing: 0.32 },
    });
  });

  it('avisa quando o mes passa do teto configurado', async () => {
    const custo = await criar({ alertaMensal: 5 }).resumo(
      supervisora,
      periodo,
      AGORA,
    );

    expect(custo.mesAtual).toMatchObject({
      total: 7,
      limite: 5,
      acimaDoLimite: true,
    });
  });

  it('usa o teto da empresa no lugar do .env (Lote 9)', async () => {
    clinica.findUniqueOrThrow.mockResolvedValue({
      fusoHorario: 'America/Sao_Paulo',
      tetoCustoMetaMes: { toString: () => '6.50' },
    });

    const custo = await criar({ alertaMensal: 50 }).resumo(
      supervisora,
      periodo,
      AGORA,
    );

    expect(custo.mesAtual).toMatchObject({
      total: 7,
      limite: 6.5,
      acimaDoLimite: true,
    });
  });

  it('teto zero na empresa tira o aviso, mesmo com teto no .env', async () => {
    clinica.findUniqueOrThrow.mockResolvedValue({
      fusoHorario: 'America/Sao_Paulo',
      tetoCustoMetaMes: { toString: () => '0.00' },
    });

    const custo = await criar({ alertaMensal: 5 }).resumo(
      supervisora,
      periodo,
      AGORA,
    );

    expect(custo.mesAtual).toMatchObject({ limite: null, acimaDoLimite: false });
  });

  it('nao avisa abaixo do teto', async () => {
    const custo = await criar({ alertaMensal: 50 }).resumo(
      supervisora,
      periodo,
      AGORA,
    );

    expect(custo.mesAtual.acimaDoLimite).toBe(false);
  });
});
