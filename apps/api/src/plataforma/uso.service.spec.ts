import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { UsoDaPlataformaService } from './uso.service';

const PRECOS = { marketing: 0.32, utility: 0.035, service: 0.035 };

describe('UsoDaPlataformaService (Lote 9)', () => {
  const prisma = {
    clinica: { findMany: jest.fn() },
    conversa: { count: jest.fn() },
    mensagem: { groupBy: jest.fn(), count: jest.fn() },
  };
  let teto: number | null = 50;
  const config = {
    getOrThrow: () => ({ precos: PRECOS, alertaMensal: teto }),
  } as unknown as ConfigService;
  const service = new UsoDaPlataformaService(
    prisma as unknown as PrismaService,
    config,
  );

  const empresa = (id: string, fusoHorario: string) => ({
    id,
    nome: `Empresa ${id}`,
    slug: `empresa-${id}`,
    ativa: true,
    fusoHorario,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    teto = 50;
    prisma.clinica.findMany.mockResolvedValue([
      empresa('sp', 'America/Sao_Paulo'),
      empresa('am', 'America/Manaus'),
    ]);
    prisma.conversa.count.mockResolvedValue(0);
    prisma.mensagem.count.mockResolvedValue(0);
    prisma.mensagem.groupBy.mockResolvedValue([]);
  });

  it('cada empresa conta o mes no proprio fuso', async () => {
    await service.doMes('2026-12');

    const janelas = prisma.conversa.count.mock.calls.map(([args]) => [
      args.where.clinicaId,
      args.where.criadoEm.gte.toISOString(),
      args.where.criadoEm.lt.toISOString(),
    ]);
    expect(janelas).toEqual([
      ['sp', '2026-12-01T03:00:00.000Z', '2027-01-01T03:00:00.000Z'],
      ['am', '2026-12-01T04:00:00.000Z', '2027-01-01T04:00:00.000Z'],
    ]);
    // As mensagens usam a mesma janela, pelo horario informado pela Meta.
    expect(prisma.mensagem.groupBy.mock.calls[0][0].where).toMatchObject({
      clinicaId: 'sp',
      enviadaEm: {
        gte: new Date('2026-12-01T03:00:00Z'),
        lt: new Date('2027-01-01T03:00:00Z'),
      },
    });
  });

  it('soma mensagens, custo por categoria e o teto, por empresa e no total', async () => {
    prisma.conversa.count.mockImplementation(({ where }) =>
      where.clinicaId === 'sp' ? 12 : 3,
    );
    prisma.mensagem.groupBy.mockImplementation(({ by, where }) => {
      const sp = where.clinicaId === 'sp';

      if (by.includes('remetente')) {
        return [
          { remetente: 'CLIENTE', statusEntrega: 'PENDENTE', _count: { _all: sp ? 40 : 5 } },
          { remetente: 'BOT', statusEntrega: 'LIDA', _count: { _all: sp ? 30 : 4 } },
          { remetente: 'SISTEMA', statusEntrega: 'INTERNA', _count: { _all: 9 } },
        ];
      }

      return sp
        ? [
            { cobrancaCategoria: 'marketing', cobrada: true, _count: { _all: 200 } },
            { cobrancaCategoria: 'service', cobrada: false, _count: { _all: 25 } },
          ]
        : [{ cobrancaCategoria: 'utility', cobrada: true, _count: { _all: 10 } }];
    });
    prisma.mensagem.count.mockImplementation(({ where }) =>
      where.clinicaId === 'sp' ? 2 : 0,
    );

    const uso = await service.doMes('2026-12');
    const [sp, am] = uso.empresas;

    expect(sp).toMatchObject({
      conversas: 12,
      mensagens: { recebidas: 40, enviadas: 30, falharam: 0 },
      custo: { cobradas: 200, gratuitas: 25, total: 64, aguardandoMeta: 2 },
      teto: { valor: 50, acima: true },
    });
    expect(am).toMatchObject({
      custo: { cobradas: 10, total: 0.35 },
      teto: { valor: 50, acima: false },
    });
    expect(uso.total).toEqual({
      conversas: 15,
      recebidas: 45,
      enviadas: 34,
      falharam: 0,
      cobradas: 210,
      gratuitas: 25,
      aguardandoMeta: 2,
      custo: 64.35,
      incompleto: false,
      acimaDoTeto: 1,
    });
    expect(uso.precos).toEqual(PRECOS);
    expect(uso.tetoPadrao).toBe(50);
  });

  it('categoria sem preco marca o total como incompleto', async () => {
    prisma.mensagem.groupBy.mockImplementation(({ by }) =>
      by.includes('remetente')
        ? []
        : [{ cobrancaCategoria: 'categoria_nova', cobrada: true, _count: { _all: 3 } }],
    );

    const uso = await service.doMes('2026-12');

    expect(uso.empresas[0].custo.incompleto).toBe(true);
    expect(uso.total.incompleto).toBe(true);
  });

  it('aguardando a Meta: so o que saiu, foi aceito e ainda nao tem cobranca', async () => {
    await service.doMes('2026-12');

    expect(prisma.mensagem.count.mock.calls[0][0].where).toMatchObject({
      clinicaId: 'sp',
      remetente: { not: 'CLIENTE' },
      statusEntrega: { in: ['ENVIADA', 'ENTREGUE', 'LIDA'] },
      cobrada: null,
    });
  });

  it('sem teto no .env, ninguem passa do teto', async () => {
    teto = null;
    prisma.mensagem.groupBy.mockImplementation(({ by }) =>
      by.includes('remetente')
        ? []
        : [{ cobrancaCategoria: 'marketing', cobrada: true, _count: { _all: 1000 } }],
    );

    const uso = await service.doMes('2026-12');

    expect(uso.empresas[0].teto).toEqual({
      valor: null,
      proprio: false,
      acima: false,
    });
    expect(uso.total.acimaDoTeto).toBe(0);
  });

  it('o teto proprio da empresa vence o do .env; zero tira o aviso so dela', async () => {
    prisma.clinica.findMany.mockResolvedValue([
      { ...empresa('sp', 'America/Sao_Paulo'), tetoCustoMetaMes: { toString: () => '300.00' } },
      { ...empresa('am', 'America/Manaus'), tetoCustoMetaMes: { toString: () => '0.00' } },
      { ...empresa('rj', 'America/Sao_Paulo'), tetoCustoMetaMes: null },
    ]);
    prisma.mensagem.groupBy.mockImplementation(({ by }) =>
      by.includes('remetente')
        ? []
        : [{ cobrancaCategoria: 'marketing', cobrada: true, _count: { _all: 200 } }],
    );

    const uso = await service.doMes('2026-12');

    // 200 x 0,32 = 64 para cada uma; o teto do .env e 50.
    expect(uso.empresas.map((e) => e.teto)).toEqual([
      { valor: 300, proprio: true, acima: false },
      { valor: null, proprio: true, acima: false },
      { valor: 50, proprio: false, acima: true },
    ]);
    expect(uso.total.acimaDoTeto).toBe(1);
  });

  it('sem mes, usa o mes corrente de Sao Paulo', async () => {
    const uso = await service.doMes(undefined, new Date('2027-01-01T02:00:00Z'));

    expect(uso.mes).toBe('2026-12');
  });
});
