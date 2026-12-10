/**
 * Custo das mensagens na Meta, por clinica (Lote 1, item 1 do comparativo
 * com o guia de plataforma de atendimento).
 *
 * A Meta nao diz quanto cobrou: em cada callback de status ela diz se a
 * mensagem e cobrada (`billable`) e em qual categoria. O custo aqui e essa
 * contagem vezes o preco configurado por categoria — uma estimativa, que bate
 * com a fatura enquanto os precos do `.env` baterem com a tabela da Meta.
 *
 * Funcoes puras; a consulta fica no `CustoMetaService`.
 */

/** Uma linha do `groupBy` de mensagens por categoria e cobranca. */
export interface GrupoDeCobranca {
  categoria: string;
  cobrada: boolean;
  mensagens: number;
}

export interface LinhaDeCusto {
  categoria: string;
  /** Mensagens cobradas nesta categoria. */
  mensagens: number;
  /** Reais por mensagem; `null` quando a categoria nao tem preco configurado. */
  precoUnitario: number | null;
  total: number | null;
}

export interface ResumoDeCusto {
  cobradas: number;
  /** Com informacao de cobranca e marcadas pela Meta como gratuitas. */
  gratuitas: number;
  porCategoria: LinhaDeCusto[];
  /** Soma das categorias com preco. */
  total: number;
  /**
   * Alguma categoria cobrada nao tem preco configurado: o total esta abaixo do
   * real. A Meta cria categoria nova de vez em quando.
   */
  incompleto: boolean;
}

const centavos = (valor: number): number => Math.round(valor * 100) / 100;

export function resumirCusto(
  grupos: GrupoDeCobranca[],
  precos: Record<string, number>,
): ResumoDeCusto {
  const porCategoria = new Map<string, number>();
  let gratuitas = 0;

  for (const grupo of grupos) {
    if (!grupo.cobrada) {
      gratuitas += grupo.mensagens;
      continue;
    }

    porCategoria.set(
      grupo.categoria,
      (porCategoria.get(grupo.categoria) ?? 0) + grupo.mensagens,
    );
  }

  const linhas: LinhaDeCusto[] = [...porCategoria.entries()]
    .map(([categoria, mensagens]) => {
      const preco = precos[categoria];
      const precoUnitario = preco === undefined ? null : preco;

      return {
        categoria,
        mensagens,
        precoUnitario,
        total:
          precoUnitario === null ? null : centavos(mensagens * precoUnitario),
      };
    })
    // Mais caro primeiro: e a linha que explica a fatura.
    .sort(
      (a, b) => (b.total ?? 0) - (a.total ?? 0) || b.mensagens - a.mensagens,
    );

  return {
    cobradas: linhas.reduce((soma, linha) => soma + linha.mensagens, 0),
    gratuitas,
    porCategoria: linhas,
    total: centavos(
      linhas.reduce((soma, linha) => soma + (linha.total ?? 0), 0),
    ),
    incompleto: linhas.some((linha) => linha.precoUnitario === null),
  };
}

/** Decimal do Prisma (ou numero) em reais; nulo continua nulo. */
export const emReais = (
  valor: { toString(): string } | null | undefined,
): number | null => (valor == null ? null : Number(valor.toString()));

/**
 * Teto que vale para a empresa (Lote 9): o dela, se o operador definiu; senao
 * o da plataforma (`META_ALERTA_CUSTO_MES`). Zero desliga o aviso so dela.
 */
export function tetoDaEmpresa(
  proprio: number | null,
  daPlataforma: number | null,
): number | null {
  if (proprio === null) return daPlataforma;

  return proprio > 0 ? proprio : null;
}

/** Diferenca entre o relogio do fuso e o UTC naquele instante, em ms. */
export function deslocamentoDoFuso(instante: Date, fuso: string): number {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: fuso,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(instante)
      .map((parte) => [parte.type, parte.value]),
  );

  const comoUtc = Date.UTC(
    Number(partes.year),
    Number(partes.month) - 1,
    Number(partes.day),
    Number(partes.hour),
    Number(partes.minute),
    Number(partes.second),
  );

  return comoUtc - instante.getTime();
}

/**
 * Meia-noite do dia 1 do mes corrente, no fuso da clinica. O "mes" do aviso
 * de teto e o da clinica: em UTC, a virada do mes no Brasil aconteceria as 21h
 * do ultimo dia.
 */
export function inicioDoMes(agora: Date, fuso: string): Date {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: fuso,
      year: 'numeric',
      month: '2-digit',
    })
      .formatToParts(agora)
      .map((parte) => [parte.type, parte.value]),
  );

  const meiaNoiteComoUtc = Date.UTC(
    Number(partes.year),
    Number(partes.month) - 1,
    1,
  );

  return new Date(
    meiaNoiteComoUtc - deslocamentoDoFuso(new Date(meiaNoiteComoUtc), fuso),
  );
}
