import { FERIADOS_PADRAO } from './feriados';
import {
  estaEmHorarioDeAtendimento,
  fusoValido,
  HORARIO_PADRAO,
  horarioDaClinica,
  momentoLocal,
  problemaNoHorario,
  proximaAbertura,
} from './horario';

const FUSO = 'America/Sao_Paulo';

/** 2026-08-17 e uma segunda-feira. Horarios em UTC-3 (Sao Paulo). */
const segundaDeManha = new Date('2026-08-17T13:00:00.000Z'); // 10:00 local
const segundaDeMadrugada = new Date('2026-08-17T05:00:00.000Z'); // 02:00 local
const segundaANoite = new Date('2026-08-17T23:30:00.000Z'); // 20:30 local
const sabadoDeManha = new Date('2026-08-22T13:00:00.000Z'); // 10:00 local
const sabadoDeTarde = new Date('2026-08-22T18:00:00.000Z'); // 15:00 local
const domingo = new Date('2026-08-23T15:00:00.000Z'); // 12:00 local

describe('momentoLocal', () => {
  it('usa o fuso da clinica, nao o do servidor', () => {
    // 2026-08-17T02:00Z ainda e domingo 23h em Sao Paulo.
    expect(momentoLocal(new Date('2026-08-17T02:00:00.000Z'), FUSO)).toEqual({
      diaIso: 7,
      minutos: 23 * 60,
    });
  });

  it('trata a meia-noite local como minuto zero', () => {
    expect(momentoLocal(new Date('2026-08-17T03:00:00.000Z'), FUSO)).toEqual({
      diaIso: 1,
      minutos: 0,
    });
  });
});

describe('estaEmHorarioDeAtendimento', () => {
  it('aberto em dia util dentro da janela', () => {
    expect(estaEmHorarioDeAtendimento(segundaDeManha, HORARIO_PADRAO, FUSO)).toBe(
      true,
    );
  });

  it('fechado de madrugada e depois do expediente', () => {
    expect(
      estaEmHorarioDeAtendimento(segundaDeMadrugada, HORARIO_PADRAO, FUSO),
    ).toBe(false);
    expect(estaEmHorarioDeAtendimento(segundaANoite, HORARIO_PADRAO, FUSO)).toBe(
      false,
    );
  });

  it('sabado abre so meio periodo', () => {
    expect(estaEmHorarioDeAtendimento(sabadoDeManha, HORARIO_PADRAO, FUSO)).toBe(
      true,
    );
    expect(estaEmHorarioDeAtendimento(sabadoDeTarde, HORARIO_PADRAO, FUSO)).toBe(
      false,
    );
  });

  it('domingo fechado (dia ausente do horario)', () => {
    expect(estaEmHorarioDeAtendimento(domingo, HORARIO_PADRAO, FUSO)).toBe(false);
  });

  it('o fim da janela e exclusivo: 18:00 ja esta fechado', () => {
    const dezoito = new Date('2026-08-17T21:00:00.000Z');

    expect(estaEmHorarioDeAtendimento(dezoito, HORARIO_PADRAO, FUSO)).toBe(false);
  });

  it('aceita duas janelas no mesmo dia (intervalo de almoco)', () => {
    const horario = {
      '1': [
        { inicio: '08:00', fim: '12:00' },
        { inicio: '14:00', fim: '18:00' },
      ],
    };
    const meioDia = new Date('2026-08-17T16:00:00.000Z'); // 13:00 local

    expect(estaEmHorarioDeAtendimento(segundaDeManha, horario, FUSO)).toBe(true);
    expect(estaEmHorarioDeAtendimento(meioDia, horario, FUSO)).toBe(false);
  });

  it('janela invalida e ignorada em vez de abrir a clinica por acidente', () => {
    const horario = {
      '1': [
        { inicio: '18:00', fim: '08:00' },
        { inicio: 'oito', fim: 'seis' },
      ],
    };

    expect(estaEmHorarioDeAtendimento(segundaDeManha, horario, FUSO)).toBe(false);
  });

  it('muda de resultado quando o fuso muda', () => {
    // 22:00 em Sao Paulo e 01:00 do dia seguinte em Lisboa: os dois fechados,
    // mas 07:30 local em Sao Paulo ainda esta fechado enquanto em Lisboa (11:30)
    // ja abriu.
    const horaLimite = new Date('2026-08-17T10:30:00.000Z');

    expect(estaEmHorarioDeAtendimento(horaLimite, HORARIO_PADRAO, FUSO)).toBe(
      false,
    );
    expect(
      estaEmHorarioDeAtendimento(horaLimite, HORARIO_PADRAO, 'Europe/Lisbon'),
    ).toBe(true);
  });
});

describe('proximaAbertura', () => {
  it('de madrugada, aponta para hoje', () => {
    expect(proximaAbertura(segundaDeMadrugada, HORARIO_PADRAO, FUSO)).toBe(
      'hoje às 08:00',
    );
  });

  it('depois do expediente, aponta para amanha', () => {
    expect(proximaAbertura(segundaANoite, HORARIO_PADRAO, FUSO)).toBe(
      'amanhã às 08:00',
    );
  });

  it('sabado a tarde, aponta para o proximo dia util pelo nome', () => {
    expect(proximaAbertura(sabadoDeTarde, HORARIO_PADRAO, FUSO)).toBe(
      'na segunda-feira às 08:00',
    );
  });

  it('domingo, aponta para amanha', () => {
    expect(proximaAbertura(domingo, HORARIO_PADRAO, FUSO)).toBe(
      'amanhã às 08:00',
    );
  });

  it('sem nenhum horario valido, prefere nao prometer nada', () => {
    expect(proximaAbertura(segundaDeManha, {}, FUSO)).toBeUndefined();
  });

  it('sabado e domingo levam "no", e nao "na"', () => {
    // Quinta-feira 20/08/2026 20:00 local; so abre sabado.
    const quintaANoite = new Date('2026-08-20T23:00:00.000Z');

    expect(
      proximaAbertura(quintaANoite, { '6': [{ inicio: '08:00', fim: '12:00' }] }, FUSO),
    ).toBe('no sábado às 08:00');
  });
});

describe('feriados (Lote 1)', () => {
  // 25/12/2026 e uma sexta-feira.
  const natalDeManha = new Date('2026-12-25T13:00:00.000Z'); // 10:00 local
  const vesperaANoite = new Date('2026-12-24T23:00:00.000Z'); // 20:00 local

  it('feriado fecha o dia inteiro, mesmo dentro da janela da semana', () => {
    expect(
      estaEmHorarioDeAtendimento(natalDeManha, HORARIO_PADRAO, FUSO, FERIADOS_PADRAO),
    ).toBe(false);
  });

  it('sem feriados informados, o comportamento antigo segue igual', () => {
    expect(estaEmHorarioDeAtendimento(natalDeManha, HORARIO_PADRAO, FUSO)).toBe(
      true,
    );
  });

  it('feriado em que a clinica abre volta a seguir o horario', () => {
    expect(
      estaEmHorarioDeAtendimento(natalDeManha, HORARIO_PADRAO, FUSO, {
        ...FERIADOS_PADRAO,
        abre: ['12-25'],
      }),
    ).toBe(true);
  });

  it('a reabertura pula o feriado', () => {
    expect(
      proximaAbertura(vesperaANoite, HORARIO_PADRAO, FUSO, FERIADOS_PADRAO),
    ).toBe('no sábado às 08:00');
  });

  it('retorno a uma semana ou mais vai pela data, como no recesso', () => {
    // Sabado 19/12/2026 15:00 local, depois do meio periodo; recesso ate 02/01.
    const sabadoDeTardeDezembro = new Date('2026-12-19T18:00:00.000Z');
    const recesso = {
      ...FERIADOS_PADRAO,
      fechada: [
        '2026-12-21',
        '2026-12-22',
        '2026-12-23',
        '2026-12-24',
        '2026-12-26',
        '2026-12-28',
        '2026-12-29',
        '2026-12-30',
        '2026-12-31',
        '2027-01-02',
      ],
    };

    expect(
      proximaAbertura(sabadoDeTardeDezembro, HORARIO_PADRAO, FUSO, recesso),
    ).toBe('no dia 04/01 às 08:00');
  });
});

describe('horarioDaClinica', () => {
  it('cai no padrao quando a coluna esta nula ou invalida', () => {
    expect(horarioDaClinica(null)).toEqual(HORARIO_PADRAO);
    expect(horarioDaClinica('seg a sex')).toEqual(HORARIO_PADRAO);
    expect(horarioDaClinica([])).toEqual(HORARIO_PADRAO);
    expect(horarioDaClinica({})).toEqual(HORARIO_PADRAO);
  });

  it('mantem o que a clinica configurou', () => {
    const configurado = { '3': [{ inicio: '09:00', fim: '17:00' }] };

    expect(horarioDaClinica(configurado)).toEqual(configurado);
  });

  it('descarta dias fora de 1-7 e entradas que nao sao janelas', () => {
    expect(
      horarioDaClinica({
        '1': [{ inicio: '08:00', fim: '12:00' }],
        '9': [{ inicio: '08:00', fim: '12:00' }],
        '2': 'aberto',
        '3': [{ inicio: 8 }],
      }),
    ).toEqual({ '1': [{ inicio: '08:00', fim: '12:00' }] });
  });
});

describe('validacao estrita do horario (Fase 14.5)', () => {
  it('aceita horario bem formado, com intervalo de almoco', () => {
    expect(
      problemaNoHorario({
        '1': [
          { inicio: '08:00', fim: '12:00' },
          { inicio: '13:00', fim: '18:00' },
        ],
        '6': [{ inicio: '08:00', fim: '12:00' }],
      }),
    ).toBeNull();
  });

  it('recusa o que o parser leniente aceitaria calado', () => {
    // `horarioDaClinica` cai no padrao em silencio, o que em runtime protege o
    // bot; na configuracao, aceitaria uma clinica atendendo em outro horario.
    expect(horarioDaClinica({})).toEqual(HORARIO_PADRAO);
    expect(problemaNoHorario({})).toMatch(/pelo menos um dia/);

    expect(horarioDaClinica({ '9': [{ inicio: '08:00', fim: '12:00' }] })).toEqual(
      HORARIO_PADRAO,
    );
    expect(problemaNoHorario({ '9': [] })).not.toBeNull();
  });

  it('recusa dia sem janela nenhuma', () => {
    expect(problemaNoHorario({ '1': [] })).toMatch(/pelo menos uma janela/);
  });

  it('recusa hora impossivel', () => {
    expect(
      problemaNoHorario({ '1': [{ inicio: '25:00', fim: '26:00' }] }),
    ).toMatch(/HH:MM/);
  });

  it('recusa lista no lugar do objeto', () => {
    expect(problemaNoHorario([])).not.toBeNull();
    expect(problemaNoHorario(null)).not.toBeNull();
  });

  describe('fuso', () => {
    it('aceita os fusos que a clinica usaria', () => {
      expect(fusoValido('America/Sao_Paulo')).toBe(true);
      expect(fusoValido('America/Manaus')).toBe(true);
      expect(fusoValido('UTC')).toBe(true);
    });

    it('recusa fuso inventado', () => {
      expect(fusoValido('America/Nao_Existe')).toBe(false);
    });
  });
});
