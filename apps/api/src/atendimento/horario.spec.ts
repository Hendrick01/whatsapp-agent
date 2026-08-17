import {
  estaEmHorarioDeAtendimento,
  HORARIO_PADRAO,
  horarioDaClinica,
  momentoLocal,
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
