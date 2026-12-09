/**
 * Feriados da clinica (Lote 1, item do comparativo com o guia de plataforma de
 * atendimento).
 *
 * Sem isto o bot tratava o Natal numa quinta-feira como quinta-feira comum: o
 * paciente era passado para uma equipe que nao estava la, e ficava sem
 * resposta ate o dia seguinte. Com feriado, o bot avisa que a clinica esta
 * fechada e diz quando volta, como faz fora do expediente.
 *
 * Tres fontes, na ordem em que valem:
 * 1. `abre`: a clinica abre mesmo sendo feriado (vence tudo).
 * 2. `fechada`: datas da propria clinica — feriado municipal, recesso.
 * 3. Feriados nacionais (se `nacionais`) e os pontos facultativos marcados.
 *
 * Datas da clinica em `MM-DD` (repete todo ano) ou `AAAA-MM-DD` (uma vez so).
 */

export interface FeriadosDaClinica {
  /** Fecha nos feriados nacionais. */
  nacionais: boolean;
  /** Ponto facultativo: segunda e terca de Carnaval. */
  carnaval: boolean;
  /** Ponto facultativo: Corpus Christi. */
  corpusChristi: boolean;
  /** Datas em que a clinica fecha: `MM-DD` ou `AAAA-MM-DD`. */
  fechada: string[];
  /** Feriados em que a clinica abre mesmo assim: `MM-DD` ou `AAAA-MM-DD`. */
  abre: string[];
}

/**
 * Default de clinica que nunca configurou: fecha nos feriados nacionais, que e
 * o caso de quase todo consultorio. Quem atende em feriado desliga na tela.
 */
export const FERIADOS_PADRAO: FeriadosDaClinica = {
  nacionais: true,
  carnaval: false,
  corpusChristi: false,
  fechada: [],
  abre: [],
};

/** Dia do calendario, sem hora nem fuso. */
export interface DiaDoCalendario {
  ano: number;
  /** 1 a 12. */
  mes: number;
  dia: number;
}

/** Limite de datas proprias: suficiente para qualquer calendario real. */
const MAXIMO_DE_DATAS = 60;

const DATA_RECORRENTE = /^(\d{2})-(\d{2})$/;
const DATA_UNICA = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Feriados nacionais de data fixa (Leis 662/1949, 6.802/1980, 14.759/2023). */
const NACIONAIS_FIXOS: Record<string, string> = {
  '01-01': 'Confraternização Universal',
  '04-21': 'Tiradentes',
  '05-01': 'Dia do Trabalho',
  '09-07': 'Independência do Brasil',
  '10-12': 'Nossa Senhora Aparecida',
  '11-02': 'Finados',
  '11-15': 'Proclamação da República',
  '11-20': 'Dia da Consciência Negra',
  '12-25': 'Natal',
};

const dois = (numero: number): string => String(numero).padStart(2, '0');

const chaveRecorrente = (dia: DiaDoCalendario): string =>
  `${dois(dia.mes)}-${dois(dia.dia)}`;

const chaveUnica = (dia: DiaDoCalendario): string =>
  `${dia.ano}-${chaveRecorrente(dia)}`;

/** Domingo de Pascoa (algoritmo de Meeus/Jones/Butcher, calendario gregoriano). */
export function domingoDePascoa(ano: number): DiaDoCalendario {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;

  return { ano, mes, dia };
}

/** Soma dias a uma data do calendario (negativo volta). */
export function somarDias(
  dia: DiaDoCalendario,
  quantos: number,
): DiaDoCalendario {
  const data = new Date(Date.UTC(dia.ano, dia.mes - 1, dia.dia + quantos));

  return {
    ano: data.getUTCFullYear(),
    mes: data.getUTCMonth() + 1,
    dia: data.getUTCDate(),
  };
}

/** Dia ISO da semana (1 = segunda ... 7 = domingo). */
export function diaDaSemana(dia: DiaDoCalendario): number {
  const domingoZero = new Date(
    Date.UTC(dia.ano, dia.mes - 1, dia.dia),
  ).getUTCDay();

  return domingoZero === 0 ? 7 : domingoZero;
}

/** Que dia e hoje no fuso da clinica. */
export function diaLocal(agora: Date, fuso: string): DiaDoCalendario {
  const partes = new Map(
    new Intl.DateTimeFormat('en-US', {
      timeZone: fuso,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(agora)
      .map((parte) => [parte.type, parte.value]),
  );

  return {
    ano: Number(partes.get('year')),
    mes: Number(partes.get('month')),
    dia: Number(partes.get('day')),
  };
}

/** Feriados moveis do ano, pela Pascoa, por chave `MM-DD`. */
function moveis(ano: number, feriados: FeriadosDaClinica): Map<string, string> {
  const pascoa = domingoDePascoa(ano);
  const lista = new Map<string, string>();

  if (feriados.nacionais) {
    lista.set(chaveRecorrente(somarDias(pascoa, -2)), 'Sexta-feira Santa');
  }

  if (feriados.carnaval) {
    lista.set(chaveRecorrente(somarDias(pascoa, -48)), 'Carnaval');
    lista.set(chaveRecorrente(somarDias(pascoa, -47)), 'Carnaval');
  }

  if (feriados.corpusChristi) {
    lista.set(chaveRecorrente(somarDias(pascoa, 60)), 'Corpus Christi');
  }

  return lista;
}

/**
 * Por que a clinica esta fechada nesse dia, ou `undefined` se o dia segue o
 * horario normal da semana.
 */
export function feriadoDoDia(
  dia: DiaDoCalendario,
  feriados: FeriadosDaClinica,
): string | undefined {
  const recorrente = chaveRecorrente(dia);
  const unica = chaveUnica(dia);

  if (feriados.abre.includes(recorrente) || feriados.abre.includes(unica)) {
    return undefined;
  }

  if (
    feriados.fechada.includes(recorrente) ||
    feriados.fechada.includes(unica)
  ) {
    return 'Feriado da empresa';
  }

  if (feriados.nacionais && NACIONAIS_FIXOS[recorrente]) {
    return NACIONAIS_FIXOS[recorrente];
  }

  return moveis(dia.ano, feriados).get(recorrente);
}

/** Os proximos dias fechados por feriado, para a tela conferir. */
export function proximosFeriados(
  hoje: DiaDoCalendario,
  feriados: FeriadosDaClinica,
  quantos = 5,
  horizonteEmDias = 366,
): Array<{ data: string; nome: string }> {
  const lista: Array<{ data: string; nome: string }> = [];

  for (let avanco = 0; avanco < horizonteEmDias; avanco += 1) {
    const dia = somarDias(hoje, avanco);
    const nome = feriadoDoDia(dia, feriados);

    if (nome) {
      lista.push({ data: chaveUnica(dia), nome });

      if (lista.length >= quantos) {
        break;
      }
    }
  }

  return lista;
}

/** Data `MM-DD` ou `AAAA-MM-DD` que existe no calendario. */
export function dataDeFeriadoValida(valor: string): boolean {
  const recorrente = DATA_RECORRENTE.exec(valor);

  if (recorrente) {
    // 2024 e bissexto: 29 de fevereiro vale como data recorrente.
    return dataExiste(2024, Number(recorrente[1]), Number(recorrente[2]));
  }

  const unica = DATA_UNICA.exec(valor);

  return unica
    ? dataExiste(Number(unica[1]), Number(unica[2]), Number(unica[3]))
    : false;
}

function dataExiste(ano: number, mes: number, dia: number): boolean {
  const data = new Date(Date.UTC(ano, mes - 1, dia));

  return (
    data.getUTCFullYear() === ano &&
    data.getUTCMonth() === mes - 1 &&
    data.getUTCDate() === dia
  );
}

function listaDeDatas(valor: unknown): string[] {
  return Array.isArray(valor)
    ? valor.filter(
        (item): item is string =>
          typeof item === 'string' && dataDeFeriadoValida(item),
      )
    : [];
}

/**
 * Le o JSON guardado na clinica. Leniente como `horarioDaClinica`: um valor
 * estranho no banco nao pode derrubar o bot, entao o que nao se entende cai no
 * padrao.
 */
export function feriadosDaClinica(valor: unknown): FeriadosDaClinica {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) {
    return FERIADOS_PADRAO;
  }

  const bruto = valor as Record<string, unknown>;
  const booleano = (campo: keyof FeriadosDaClinica): boolean =>
    typeof bruto[campo] === 'boolean'
      ? (bruto[campo] as boolean)
      : (FERIADOS_PADRAO[campo] as boolean);

  return {
    nacionais: booleano('nacionais'),
    carnaval: booleano('carnaval'),
    corpusChristi: booleano('corpusChristi'),
    fechada: listaDeDatas(bruto.fechada),
    abre: listaDeDatas(bruto.abre),
  };
}

/**
 * Validacao estrita para quando alguem configura pelo painel: data torta
 * descartada em silencio deixaria a clinica achando que fecha num dia em que o
 * bot vai atender. Devolve o motivo da recusa, ou `null`.
 */
export function problemaNosFeriados(valor: unknown): string | null {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) {
    return 'Informe os feriados como um objeto';
  }

  const bruto = valor as Record<string, unknown>;

  for (const campo of ['nacionais', 'carnaval', 'corpusChristi'] as const) {
    if (typeof bruto[campo] !== 'boolean') {
      return `Informe "${campo}" como verdadeiro ou falso`;
    }
  }

  for (const campo of ['fechada', 'abre'] as const) {
    const lista = bruto[campo];

    if (!Array.isArray(lista)) {
      return `Informe "${campo}" como uma lista de datas`;
    }

    if (lista.length > MAXIMO_DE_DATAS) {
      return `No maximo ${MAXIMO_DE_DATAS} datas em "${campo}"`;
    }

    for (const data of lista) {
      if (typeof data !== 'string' || !dataDeFeriadoValida(data)) {
        return `Data invalida em "${campo}": use MM-DD (todo ano) ou AAAA-MM-DD (uma vez); veio "${String(data)}"`;
      }
    }
  }

  return null;
}
