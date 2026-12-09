/**
 * Contas puras do uso por empresa (Lote 9). A consulta fica no
 * `UsoDaPlataformaService`.
 */
import { inicioDoMes } from '../metricas/custo-meta';

/** `AAAA-MM`, com mes de 01 a 12. */
export const FORMATO_DO_MES = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Fuso do mes padrao da rota, o mesmo padrao de `clinicas.fuso_horario`. */
export const FUSO_PADRAO = 'America/Sao_Paulo';

/** O mes (`AAAA-MM`) em que `agora` cai, no fuso dado. */
export function mesDe(agora: Date, fuso: string): string {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: fuso,
      year: 'numeric',
      month: '2-digit',
    })
      .formatToParts(agora)
      .map((parte) => [parte.type, parte.value]),
  );

  return `${partes.year}-${partes.month}`;
}

/**
 * Comeco do mes e comeco do mes seguinte, no fuso da empresa: o intervalo e
 * `[de, ate)`. Cada empresa fecha o mes no proprio relogio, entao duas
 * empresas em fusos diferentes tem intervalos diferentes para o mesmo `mes`.
 *
 * Parte do dia 15 ao meio-dia em UTC porque nenhum fuso (de -12h a +14h) tira
 * esse instante do mes certo, e o `inicioDoMes` do Lote 1 acha a virada.
 */
export function limitesDoMes(
  mes: string,
  fuso: string,
): { de: Date; ate: Date } {
  if (!FORMATO_DO_MES.test(mes)) {
    throw new Error(`Mes invalido: ${mes} (use AAAA-MM)`);
  }

  const [ano, numero] = mes.split('-').map(Number);

  return {
    de: inicioDoMes(new Date(Date.UTC(ano, numero - 1, 15, 12)), fuso),
    // Date.UTC passa de dezembro para janeiro do ano seguinte sozinho.
    ate: inicioDoMes(new Date(Date.UTC(ano, numero, 15, 12)), fuso),
  };
}

/** Uma linha do `groupBy` de mensagens por remetente e situacao da entrega. */
export interface GrupoDeMensagens {
  remetente: string;
  statusEntrega: string;
  mensagens: number;
}

/** O que a Meta aceitou: o que conta como enviado. */
export const ACEITAS_PELA_META = ['ENVIADA', 'ENTREGUE', 'LIDA'] as const;

export interface ContagemDeMensagens {
  /** Do cliente para a empresa. */
  recebidas: number;
  /** Do bot, do atendente ou de automacao, aceitas pela Meta. */
  enviadas: number;
  /** Recusadas pela Meta. */
  falharam: number;
}

/**
 * Notas internas (`INTERNA`) e o que ainda esta saindo (`PENDENTE`) ficam de
 * fora: nao sao conversa com o cliente.
 */
export function contarMensagens(
  grupos: GrupoDeMensagens[],
): ContagemDeMensagens {
  const contagem = { recebidas: 0, enviadas: 0, falharam: 0 };

  for (const grupo of grupos) {
    if (grupo.remetente === 'CLIENTE') {
      contagem.recebidas += grupo.mensagens;
    } else if (
      (ACEITAS_PELA_META as readonly string[]).includes(grupo.statusEntrega)
    ) {
      contagem.enviadas += grupo.mensagens;
    } else if (grupo.statusEntrega === 'FALHOU') {
      contagem.falharam += grupo.mensagens;
    }
  }

  return contagem;
}

/** Soma em reais sem a sobra de ponto flutuante (0,1 + 0,2). */
export const somarReais = (valores: number[]): number =>
  Math.round(valores.reduce((soma, valor) => soma + valor * 100, 0)) / 100;
