import {
  emReais,
  inicioDoMes,
  resumirCusto,
  tetoDaEmpresa,
} from './custo-meta';

const PRECOS = { marketing: 0.32, utility: 0.035, service: 0.035 };

describe('resumirCusto (Lote 1)', () => {
  it('multiplica as cobradas pelo preco da categoria e soma', () => {
    const resumo = resumirCusto(
      [
        { categoria: 'utility', cobrada: true, mensagens: 300 },
        { categoria: 'marketing', cobrada: true, mensagens: 10 },
      ],
      PRECOS,
    );

    expect(resumo).toEqual({
      cobradas: 310,
      gratuitas: 0,
      // Mais caro primeiro.
      porCategoria: [
        {
          categoria: 'utility',
          mensagens: 300,
          precoUnitario: 0.035,
          total: 10.5,
        },
        {
          categoria: 'marketing',
          mensagens: 10,
          precoUnitario: 0.32,
          total: 3.2,
        },
      ],
      total: 13.7,
      incompleto: false,
    });
  });

  it('gratuita conta a parte e nao entra no total', () => {
    const resumo = resumirCusto(
      [
        { categoria: 'service', cobrada: false, mensagens: 900 },
        { categoria: 'service', cobrada: true, mensagens: 100 },
      ],
      PRECOS,
    );

    expect(resumo.gratuitas).toBe(900);
    expect(resumo.cobradas).toBe(100);
    expect(resumo.total).toBe(3.5);
  });

  it('categoria sem preco aparece, sem valor, e marca o total como incompleto', () => {
    const resumo = resumirCusto(
      [
        { categoria: 'utility', cobrada: true, mensagens: 2 },
        {
          categoria: 'authentication_international',
          cobrada: true,
          mensagens: 5,
        },
      ],
      PRECOS,
    );

    expect(resumo.incompleto).toBe(true);
    expect(resumo.total).toBe(0.07);
    expect(resumo.porCategoria).toContainEqual({
      categoria: 'authentication_international',
      mensagens: 5,
      precoUnitario: null,
      total: null,
    });
  });

  it('preco zero e preco, nao ausencia', () => {
    const resumo = resumirCusto(
      [{ categoria: 'service', cobrada: true, mensagens: 4 }],
      { service: 0 },
    );

    expect(resumo.incompleto).toBe(false);
    expect(resumo.total).toBe(0);
  });

  it('arredonda em centavos sem acumular erro de ponto flutuante', () => {
    const resumo = resumirCusto(
      [{ categoria: 'utility', cobrada: true, mensagens: 3 }],
      { utility: 0.1 },
    );

    expect(resumo.total).toBe(0.3);
  });

  it('sem mensagem nenhuma, tudo zerado', () => {
    expect(resumirCusto([], PRECOS)).toEqual({
      cobradas: 0,
      gratuitas: 0,
      porCategoria: [],
      total: 0,
      incompleto: false,
    });
  });
});

describe('inicioDoMes', () => {
  it('e a meia-noite do dia 1 no fuso da clinica, nao em UTC', () => {
    // 1 de dezembro, 01:00 UTC = 30 de novembro, 22:00 em Sao Paulo.
    expect(
      inicioDoMes(new Date('2026-12-01T01:00:00.000Z'), 'America/Sao_Paulo'),
    ).toEqual(new Date('2026-11-01T03:00:00.000Z'));
  });

  it('no meio do mes', () => {
    expect(
      inicioDoMes(new Date('2026-12-08T15:00:00.000Z'), 'America/Sao_Paulo'),
    ).toEqual(new Date('2026-12-01T03:00:00.000Z'));
  });

  it('respeita outro fuso (Manaus, UTC-4)', () => {
    expect(
      inicioDoMes(new Date('2026-12-08T15:00:00.000Z'), 'America/Manaus'),
    ).toEqual(new Date('2026-12-01T04:00:00.000Z'));
  });
});

describe('teto por empresa (Lote 9)', () => {
  it('sem teto proprio, vale o da plataforma', () => {
    expect(tetoDaEmpresa(null, 50)).toBe(50);
    expect(tetoDaEmpresa(null, null)).toBeNull();
  });

  it('o teto proprio vence o da plataforma, para mais ou para menos', () => {
    expect(tetoDaEmpresa(300, 50)).toBe(300);
    expect(tetoDaEmpresa(10, 50)).toBe(10);
    expect(tetoDaEmpresa(10, null)).toBe(10);
  });

  it('zero tira o aviso so desta empresa', () => {
    expect(tetoDaEmpresa(0, 50)).toBeNull();
  });

  it('emReais le o Decimal do Prisma e mantem o nulo', () => {
    expect(emReais({ toString: () => '123.45' })).toBe(123.45);
    expect(emReais(null)).toBeNull();
    expect(emReais(undefined)).toBeNull();
  });
});
