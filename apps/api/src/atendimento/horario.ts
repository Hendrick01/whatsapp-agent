/**
 * Horario comercial da clinica (ETP11).
 *
 * O bot responde 24h, mas atendimento humano so existe dentro destas janelas:
 * fora delas o bot informa quando a clinica volta e encerra a conversa.
 *
 * Sem dependencia de biblioteca de data: `Intl.DateTimeFormat` com `timeZone` ja
 * resolve dia da semana e hora local, o que importa aqui. Comparar direto o
 * horario do servidor (UTC) atenderia a clinica tres horas adiantado.
 */

/** Janela de atendimento em horario local, `HH:MM`. */
export interface JanelaAtendimento {
  inicio: string;
  fim: string;
}

/** Chave = dia ISO da semana (1 = segunda ... 7 = domingo). Dia ausente = fechado. */
export type HorarioAtendimento = Record<string, JanelaAtendimento[]>;

/**
 * Default usado quando a clinica ainda nao configurou nada: comercial de segunda
 * a sexta e meio periodo no sabado.
 */
export const HORARIO_PADRAO: HorarioAtendimento = {
  '1': [{ inicio: '08:00', fim: '18:00' }],
  '2': [{ inicio: '08:00', fim: '18:00' }],
  '3': [{ inicio: '08:00', fim: '18:00' }],
  '4': [{ inicio: '08:00', fim: '18:00' }],
  '5': [{ inicio: '08:00', fim: '18:00' }],
  '6': [{ inicio: '08:00', fim: '12:00' }],
};

export const FUSO_PADRAO = 'America/Sao_Paulo';

const DIAS = [
  'domingo',
  'segunda-feira',
  'terça-feira',
  'quarta-feira',
  'quinta-feira',
  'sexta-feira',
  'sábado',
];

interface MomentoLocal {
  /** 1 = segunda ... 7 = domingo, como nas chaves do horario. */
  diaIso: number;
  minutos: number;
}

function minutosDe(hora: string): number | undefined {
  const partes = /^(\d{1,2}):(\d{2})$/.exec(hora.trim());

  if (!partes) {
    return undefined;
  }

  const horas = Number(partes[1]);
  const minutos = Number(partes[2]);

  if (horas > 23 || minutos > 59) {
    return undefined;
  }

  return horas * 60 + minutos;
}

function paraHora(minutos: number): string {
  const horas = Math.floor(minutos / 60);
  const resto = minutos % 60;

  return `${String(horas).padStart(2, '0')}:${String(resto).padStart(2, '0')}`;
}

/** Converte um instante para dia da semana e minutos no fuso da clinica. */
export function momentoLocal(agora: Date, fuso: string): MomentoLocal {
  const formatador = new Intl.DateTimeFormat('en-US', {
    timeZone: fuso,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const partes = new Map(
    formatador.formatToParts(agora).map((parte) => [parte.type, parte.value]),
  );

  const semana: Record<string, number> = {
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Sun: 7,
  };

  const hora = Number(partes.get('hour') ?? '0');

  return {
    diaIso: semana[partes.get('weekday') ?? 'Mon'] ?? 1,
    // "24" aparece em alguns ambientes para a meia-noite com hour12: false.
    minutos: (hora === 24 ? 0 : hora) * 60 + Number(partes.get('minute') ?? '0'),
  };
}

function janelasDoDia(
  horario: HorarioAtendimento,
  diaIso: number,
): { inicio: number; fim: number }[] {
  return (horario[String(diaIso)] ?? [])
    .map((janela) => ({
      inicio: minutosDe(janela.inicio),
      fim: minutosDe(janela.fim),
    }))
    .filter(
      (janela): janela is { inicio: number; fim: number } =>
        janela.inicio !== undefined &&
        janela.fim !== undefined &&
        janela.fim > janela.inicio,
    )
    .sort((a, b) => a.inicio - b.inicio);
}

export function estaEmHorarioDeAtendimento(
  agora: Date,
  horario: HorarioAtendimento = HORARIO_PADRAO,
  fuso: string = FUSO_PADRAO,
): boolean {
  const { diaIso, minutos } = momentoLocal(agora, fuso);

  return janelasDoDia(horario, diaIso).some(
    (janela) => minutos >= janela.inicio && minutos < janela.fim,
  );
}

/**
 * Quando a clinica volta a atender, em texto pronto para a mensagem do bot
 * ("hoje as 08:00", "amanha as 08:00", "na segunda-feira as 08:00").
 *
 * Devolve `undefined` se nenhum dia tiver janela valida — melhor o bot omitir o
 * horario do que prometer um retorno inventado.
 */
export function proximaAbertura(
  agora: Date,
  horario: HorarioAtendimento = HORARIO_PADRAO,
  fuso: string = FUSO_PADRAO,
): string | undefined {
  const { diaIso, minutos } = momentoLocal(agora, fuso);

  for (let avanco = 0; avanco < 8; avanco += 1) {
    const dia = ((diaIso - 1 + avanco) % 7) + 1;

    for (const janela of janelasDoDia(horario, dia)) {
      if (avanco === 0 && janela.inicio <= minutos) {
        continue;
      }

      const hora = paraHora(janela.inicio);

      if (avanco === 0) {
        return `hoje às ${hora}`;
      }

      if (avanco === 1) {
        return `amanhã às ${hora}`;
      }

      return `na ${DIAS[dia % 7]} às ${hora}`;
    }
  }

  return undefined;
}

/** Le o JSON guardado na clinica, caindo no default se estiver ausente ou torto. */
export function horarioDaClinica(valor: unknown): HorarioAtendimento {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) {
    return HORARIO_PADRAO;
  }

  const horario: HorarioAtendimento = {};

  for (const [dia, janelas] of Object.entries(valor as Record<string, unknown>)) {
    if (!/^[1-7]$/.test(dia) || !Array.isArray(janelas)) {
      continue;
    }

    const validas = janelas.filter(
      (janela): janela is JanelaAtendimento =>
        typeof janela === 'object' &&
        janela !== null &&
        typeof (janela as JanelaAtendimento).inicio === 'string' &&
        typeof (janela as JanelaAtendimento).fim === 'string',
    );

    if (validas.length > 0) {
      horario[dia] = validas;
    }
  }

  return Object.keys(horario).length > 0 ? horario : HORARIO_PADRAO;
}
