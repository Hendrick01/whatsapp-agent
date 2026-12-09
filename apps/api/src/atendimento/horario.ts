/**
 * Horario comercial da clinica (ETP11).
 *
 * O bot responde 24h, mas atendimento humano so existe dentro destas janelas:
 * fora delas o bot informa quando a clinica volta e encerra a conversa.
 *
 * Sem dependencia de biblioteca de data: `Intl.DateTimeFormat` com `timeZone` ja
 * resolve dia da semana e hora local, o que importa aqui. Comparar direto o
 * horario do servidor (UTC) atenderia a clinica tres horas adiantado.
 *
 * Feriado (Lote 1) fecha o dia inteiro, por cima do horario da semana: as
 * regras ficam em `feriados.ts`.
 */

import {
  diaDaSemana,
  diaLocal,
  feriadoDoDia,
  FeriadosDaClinica,
  somarDias,
} from './feriados';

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

/** Nome do dia ja com o artigo: "no sabado", "na segunda-feira". */
const DIAS = [
  'no domingo',
  'na segunda-feira',
  'na terça-feira',
  'na quarta-feira',
  'na quinta-feira',
  'na sexta-feira',
  'no sábado',
];

/**
 * Ate onde procurar a reabertura. Recesso de fim de ano passa de uma semana;
 * mais de um mes fechado e configuracao errada, e o bot prefere nao prometer.
 */
const HORIZONTE_DA_REABERTURA = 32;

const doisDigitos = (numero: number): string => String(numero).padStart(2, '0');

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
  feriados?: FeriadosDaClinica,
): boolean {
  if (feriados && feriadoDoDia(diaLocal(agora, fuso), feriados)) {
    return false;
  }

  const { diaIso, minutos } = momentoLocal(agora, fuso);

  return janelasDoDia(horario, diaIso).some(
    (janela) => minutos >= janela.inicio && minutos < janela.fim,
  );
}

/**
 * Quando a clinica volta a atender, em texto pronto para a mensagem do bot
 * ("hoje as 08:00", "amanha as 08:00", "na segunda-feira as 08:00", e "no dia
 * 02/01 as 08:00" quando o retorno passa de uma semana, como no recesso).
 *
 * Pula os feriados da clinica. Devolve `undefined` se nenhum dia tiver janela
 * valida — melhor o bot omitir o horario do que prometer um retorno inventado.
 */
export function proximaAbertura(
  agora: Date,
  horario: HorarioAtendimento = HORARIO_PADRAO,
  fuso: string = FUSO_PADRAO,
  feriados?: FeriadosDaClinica,
): string | undefined {
  const { minutos } = momentoLocal(agora, fuso);
  const hoje = diaLocal(agora, fuso);

  for (let avanco = 0; avanco < HORIZONTE_DA_REABERTURA; avanco += 1) {
    const dia = somarDias(hoje, avanco);

    if (feriados && feriadoDoDia(dia, feriados)) {
      continue;
    }

    const semana = diaDaSemana(dia);

    for (const janela of janelasDoDia(horario, semana)) {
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

      // Com uma semana ou mais, o nome do dia ficaria ambiguo ("na segunda"
      // desta semana ou da proxima?): vai a data.
      if (avanco >= 7) {
        return `no dia ${doisDigitos(dia.dia)}/${doisDigitos(dia.mes)} às ${hora}`;
      }

      return `${DIAS[semana % 7]} às ${hora}`;
    }
  }

  return undefined;
}

/**
 * Minutos de expediente entre dois instantes (Lote 2, item 11).
 *
 * Paciente que escreve as 17:55 de sexta e recebe resposta as 08:05 de segunda
 * esperou 10 minutos de expediente, e nao 62 horas: e assim que a clinica quer
 * ser medida, e e o relogio dos alertas de espera. Feriado conta como fechado.
 *
 * `teto` encerra a conta assim que for alcancado: para saber se um prazo
 * venceu, nao e preciso percorrer meses de uma conversa esquecida.
 */
export function minutosUteisEntre(
  inicio: Date,
  fim: Date,
  horario: HorarioAtendimento = HORARIO_PADRAO,
  fuso: string = FUSO_PADRAO,
  feriados?: FeriadosDaClinica,
  teto = Number.POSITIVE_INFINITY,
): number {
  if (fim.getTime() <= inicio.getTime()) {
    return 0;
  }

  const ultimoDia = diaLocal(fim, fuso);
  const limite = Date.UTC(ultimoDia.ano, ultimoDia.mes - 1, ultimoDia.dia);
  let totalMs = 0;
  let dia = diaLocal(inicio, fuso);

  for (
    let passos = 0;
    passos < HORIZONTE_DA_CONTA &&
    Date.UTC(dia.ano, dia.mes - 1, dia.dia) <= limite;
    passos += 1, dia = somarDias(dia, 1)
  ) {
    if (feriados && feriadoDoDia(dia, feriados)) {
      continue;
    }

    for (const janela of janelasDoDia(horario, diaDaSemana(dia))) {
      const abre = Math.max(
        instanteLocal(dia, janela.inicio, fuso),
        inicio.getTime(),
      );
      const fecha = Math.min(
        instanteLocal(dia, janela.fim, fuso),
        fim.getTime(),
      );

      if (fecha > abre) {
        totalMs += fecha - abre;
      }
    }

    if (totalMs / 60000 >= teto) {
      return teto;
    }
  }

  return totalMs / 60000;
}

/** Mais de um ano de espera nao muda nenhuma decisao; a conta para ai. */
const HORIZONTE_DA_CONTA = 400;

const formatadores = new Map<string, Intl.DateTimeFormat>();

/** Montar o formatador e o caro; a conta de um painel chama milhares de vezes. */
function formatadorDe(fuso: string): Intl.DateTimeFormat {
  let formatador = formatadores.get(fuso);

  if (!formatador) {
    formatador = new Intl.DateTimeFormat('en-US', {
      timeZone: fuso,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatadores.set(fuso, formatador);
  }

  return formatador;
}

/** Quanto o relogio do fuso esta a frente do UTC naquele instante, em ms. */
function deslocamento(instante: number, fuso: string): number {
  const partes = new Map(
    formatadorDe(fuso)
      .formatToParts(new Date(instante))
      .map((parte) => [parte.type, Number(parte.value)]),
  );
  const local = Date.UTC(
    partes.get('year') ?? 1970,
    (partes.get('month') ?? 1) - 1,
    partes.get('day') ?? 1,
    partes.get('hour') ?? 0,
    partes.get('minute') ?? 0,
    partes.get('second') ?? 0,
  );

  return local - (instante - (instante % 1000));
}

/** Instante (ms) em que o relogio do fuso marca `minutos` naquele dia. */
function instanteLocal(
  dia: { ano: number; mes: number; dia: number },
  minutos: number,
  fuso: string,
): number {
  const ingenuo = Date.UTC(dia.ano, dia.mes - 1, dia.dia, 0, minutos);
  const primeiro = ingenuo - deslocamento(ingenuo, fuso);

  // Segunda volta acerta o dia de troca de horario de verao.
  return ingenuo - deslocamento(primeiro, fuso);
}

/**
 * Meia-noite daquele dia no fuso da clinica (Lote 2): e onde comeca o "dia"
 * do resumo da supervisao, que nao e o dia do servidor nem o do UTC.
 */
export function inicioDoDiaLocal(
  dia: { ano: number; mes: number; dia: number },
  fuso: string = FUSO_PADRAO,
): Date {
  return new Date(instanteLocal(dia, 0, fuso));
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

/**
 * Validacao estrita, usada quando alguem **configura** o horario pelo painel.
 *
 * Existe separada de `horarioDaClinica` porque as duas precisam de posturas
 * opostas: em runtime, um JSON estranho no banco nao pode derrubar o bot, entao
 * o parser e leniente e cai no padrao. Na hora de salvar, cair no padrao em
 * silencio e o pior comportamento possivel — a clinica configuraria o horario,
 * o sistema aceitaria e continuaria atendendo em outro horario, sem avisar.
 *
 * Devolve o motivo da recusa, ou `null` quando o horario serve.
 */
export function problemaNoHorario(valor: unknown): string | null {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) {
    return 'Informe o horario como um objeto por dia da semana';
  }

  const dias = Object.entries(valor as Record<string, unknown>);

  if (dias.length === 0) {
    // Objeto vazio significa "nao configurado" para o parser em runtime, que
    // entao usa o padrao. Aceitar aqui criaria uma clinica que jura estar
    // fechada e atende de segunda a sabado.
    return 'Informe pelo menos um dia de atendimento';
  }

  for (const [dia, janelas] of dias) {
    if (!/^[1-7]$/.test(dia)) {
      return `Dia "${dia}" invalido: use 1 (segunda) a 7 (domingo)`;
    }

    if (!Array.isArray(janelas) || janelas.length === 0) {
      return `O dia ${dia} precisa de pelo menos uma janela, ou deve ser omitido para ficar fechado`;
    }

    const minutos: Array<{ inicio: number; fim: number }> = [];

    for (const janela of janelas) {
      if (
        typeof janela !== 'object' ||
        janela === null ||
        typeof (janela as JanelaAtendimento).inicio !== 'string' ||
        typeof (janela as JanelaAtendimento).fim !== 'string'
      ) {
        return `Janela invalida no dia ${dia}: informe inicio e fim`;
      }

      const { inicio, fim } = janela as JanelaAtendimento;
      const comeco = minutosDe(inicio);
      const termino = minutosDe(fim);

      if (comeco === undefined || termino === undefined) {
        return `Horario invalido no dia ${dia}: use HH:MM (veio "${inicio}" e "${fim}")`;
      }

      if (comeco >= termino) {
        return `No dia ${dia}, o fim (${fim}) precisa ser depois do inicio (${inicio})`;
      }

      minutos.push({ inicio: comeco, fim: termino });
    }

    // Duas janelas no mesmo dia sao o intervalo de almoco; sobrepostas sao erro
    // de digitacao, e o bot atenderia pela primeira que casasse.
    const ordenadas = [...minutos].sort((a, b) => a.inicio - b.inicio);

    for (let i = 1; i < ordenadas.length; i += 1) {
      if (ordenadas[i].inicio < ordenadas[i - 1].fim) {
        return `As janelas do dia ${dia} se sobrepoem`;
      }
    }
  }

  return null;
}

/** Fuso reconhecido pelo runtime — errar aqui atenderia no horario errado. */
export function fusoValido(fuso: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: fuso });
    return true;
  } catch {
    return false;
  }
}
