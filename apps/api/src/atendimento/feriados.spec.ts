import {
  dataDeFeriadoValida,
  diaDaSemana,
  diaLocal,
  domingoDePascoa,
  feriadoDoDia,
  FERIADOS_PADRAO,
  feriadosDaClinica,
  problemaNosFeriados,
  proximosFeriados,
} from './feriados';

const dia = (iso: string) => {
  const [ano, mes, d] = iso.split('-').map(Number);
  return { ano, mes, dia: d };
};

describe('domingoDePascoa', () => {
  it.each([
    [2024, '2024-03-31'],
    [2025, '2025-04-20'],
    [2026, '2026-04-05'],
    [2027, '2027-03-28'],
    [2038, '2038-04-25'],
  ])('%i cai em %s', (ano, esperado) => {
    expect(domingoDePascoa(ano)).toEqual(dia(esperado));
  });
});

describe('feriadoDoDia (Lote 1)', () => {
  it('fecha nos feriados nacionais de data fixa', () => {
    expect(feriadoDoDia(dia('2026-12-25'), FERIADOS_PADRAO)).toBe('Natal');
    expect(feriadoDoDia(dia('2026-11-20'), FERIADOS_PADRAO)).toBe(
      'Dia da Consciência Negra',
    );
    expect(feriadoDoDia(dia('2026-12-24'), FERIADOS_PADRAO)).toBeUndefined();
  });

  it('calcula a Sexta-feira Santa pela Pascoa', () => {
    expect(feriadoDoDia(dia('2026-04-03'), FERIADOS_PADRAO)).toBe(
      'Sexta-feira Santa',
    );
    expect(feriadoDoDia(dia('2027-03-26'), FERIADOS_PADRAO)).toBe(
      'Sexta-feira Santa',
    );
  });

  it('Carnaval e Corpus Christi so quando a clinica marca', () => {
    expect(feriadoDoDia(dia('2026-02-16'), FERIADOS_PADRAO)).toBeUndefined();
    expect(feriadoDoDia(dia('2026-06-04'), FERIADOS_PADRAO)).toBeUndefined();

    const comFacultativos = {
      ...FERIADOS_PADRAO,
      carnaval: true,
      corpusChristi: true,
    };

    expect(feriadoDoDia(dia('2026-02-16'), comFacultativos)).toBe('Carnaval');
    expect(feriadoDoDia(dia('2026-02-17'), comFacultativos)).toBe('Carnaval');
    expect(feriadoDoDia(dia('2026-06-04'), comFacultativos)).toBe(
      'Corpus Christi',
    );
  });

  it('desligar os nacionais tira tambem a Sexta-feira Santa', () => {
    const semNacionais = { ...FERIADOS_PADRAO, nacionais: false };

    expect(feriadoDoDia(dia('2026-12-25'), semNacionais)).toBeUndefined();
    expect(feriadoDoDia(dia('2026-04-03'), semNacionais)).toBeUndefined();
  });

  it('data propria recorrente fecha todo ano; data unica, so naquele ano', () => {
    const feriados = {
      ...FERIADOS_PADRAO,
      fechada: ['01-25', '2026-12-24'],
    };

    expect(feriadoDoDia(dia('2026-01-25'), feriados)).toBe(
      'Feriado da empresa',
    );
    expect(feriadoDoDia(dia('2031-01-25'), feriados)).toBe(
      'Feriado da empresa',
    );
    expect(feriadoDoDia(dia('2026-12-24'), feriados)).toBe(
      'Feriado da empresa',
    );
    expect(feriadoDoDia(dia('2027-12-24'), feriados)).toBeUndefined();
  });

  it('"abre" vence o feriado nacional e o proprio', () => {
    const feriados = {
      ...FERIADOS_PADRAO,
      fechada: ['04-21'],
      abre: ['04-21', '2026-11-02'],
    };

    expect(feriadoDoDia(dia('2026-04-21'), feriados)).toBeUndefined();
    expect(feriadoDoDia(dia('2026-11-02'), feriados)).toBeUndefined();
    expect(feriadoDoDia(dia('2027-11-02'), feriados)).toBe('Finados');
  });
});

describe('diaLocal e diaDaSemana', () => {
  it('o dia e o do fuso da clinica', () => {
    // 25/12 01:00 UTC ainda e 24/12 22:00 em Sao Paulo.
    expect(
      diaLocal(new Date('2026-12-25T01:00:00.000Z'), 'America/Sao_Paulo'),
    ).toEqual(dia('2026-12-24'));
  });

  it('numera como o horario: 1 = segunda, 7 = domingo', () => {
    expect(diaDaSemana(dia('2026-08-17'))).toBe(1);
    expect(diaDaSemana(dia('2026-08-23'))).toBe(7);
  });
});

describe('proximosFeriados', () => {
  it('lista os proximos dias fechados, em ordem', () => {
    expect(proximosFeriados(dia('2026-12-08'), FERIADOS_PADRAO, 3)).toEqual([
      { data: '2026-12-25', nome: 'Natal' },
      { data: '2027-01-01', nome: 'Confraternização Universal' },
      { data: '2027-03-26', nome: 'Sexta-feira Santa' },
    ]);
  });

  it('sem feriado nenhum, lista vazia', () => {
    expect(
      proximosFeriados(dia('2026-12-08'), {
        ...FERIADOS_PADRAO,
        nacionais: false,
      }),
    ).toEqual([]);
  });
});

describe('leitura e validacao', () => {
  it('JSON ausente ou torto cai no padrao, sem derrubar o bot', () => {
    expect(feriadosDaClinica(null)).toEqual(FERIADOS_PADRAO);
    expect(feriadosDaClinica('natal')).toEqual(FERIADOS_PADRAO);
    expect(
      feriadosDaClinica({ nacionais: 'sim', fechada: ['12-24', 'amanha'] }),
    ).toEqual({ ...FERIADOS_PADRAO, fechada: ['12-24'] });
  });

  it('aceita MM-DD e AAAA-MM-DD que existem no calendario', () => {
    expect(dataDeFeriadoValida('02-29')).toBe(true);
    expect(dataDeFeriadoValida('2026-12-24')).toBe(true);
    expect(dataDeFeriadoValida('02-30')).toBe(false);
    expect(dataDeFeriadoValida('2027-02-29')).toBe(false);
    expect(dataDeFeriadoValida('24/12')).toBe(false);
  });

  it('na configuracao, recusa em vez de descartar', () => {
    const valido = {
      nacionais: true,
      carnaval: false,
      corpusChristi: false,
      fechada: ['12-24'],
      abre: [],
    };

    expect(problemaNosFeriados(valido)).toBeNull();
    expect(problemaNosFeriados({ ...valido, fechada: ['31-12'] })).toMatch(
      /Data invalida em "fechada"/,
    );
    expect(problemaNosFeriados({ ...valido, carnaval: 'sim' })).toMatch(
      /carnaval/,
    );
    expect(problemaNosFeriados({ ...valido, abre: '04-21' })).toMatch(/abre/);
    expect(problemaNosFeriados([])).not.toBeNull();
    expect(
      problemaNosFeriados({
        ...valido,
        fechada: Array.from({ length: 61 }, () => '12-24'),
      }),
    ).toMatch(/No maximo/);
  });
});
