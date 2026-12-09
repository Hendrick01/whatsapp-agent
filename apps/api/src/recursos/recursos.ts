/**
 * Chaves liga/desliga por clinica (Lote 2, item 17 do comparativo com o guia
 * de plataforma de atendimento).
 *
 * O `AUTOMACOES_ATIVAS` do ambiente desliga tudo de uma vez, para todas as
 * clinicas. Isto e o degrau abaixo: ligar uma peca nova numa clinica antes das
 * outras, ou desligar so nela o que deu problema, sem deploy.
 *
 * Cada recurso nasce aqui com o seu padrao. O padrao de um recurso que ja
 * existia e `true` (ligar a chave nao pode mudar o comportamento de quem nunca
 * mexeu nela); o de uma peca nova e `false`, ate a clinica escolher.
 */

export interface DefinicaoDeRecurso {
  padrao: boolean;
  /** Texto curto para a tela da clinica. */
  descricao: string;
}

export const RECURSOS = {
  automacoes: {
    padrao: true,
    descricao:
      'Automações: lembrete de horário marcado, retorno de falta, pesquisa de satisfação e aviso de conversa sem resposta',
  },
  retornoAoAtendente: {
    padrao: false,
    descricao:
      'Cliente que volta em até 7 dias é sugerido a quem o atendeu da última vez, se estiver online, e recebe um aviso',
  },
  nomeDoAtendente: {
    padrao: false,
    descricao:
      'Nome do atendente no começo de cada mensagem, em negrito (*Ana:*)',
  },
  transcricaoDeAudio: {
    padrao: false,
    descricao:
      'Transcrição dos áudios do cliente, visível só para a equipe. O áudio vai para o servidor de transcrição configurado (TRANSCRICAO_URL)',
  },
} as const satisfies Record<string, DefinicaoDeRecurso>;

export type NomeDoRecurso = keyof typeof RECURSOS;

export type RecursosDaClinica = Record<NomeDoRecurso, boolean>;

export const NOMES_DOS_RECURSOS = Object.keys(RECURSOS) as NomeDoRecurso[];

export function ehRecurso(nome: string): nome is NomeDoRecurso {
  return Object.prototype.hasOwnProperty.call(RECURSOS, nome);
}

/** Os padroes, para quem nunca configurou nada. */
export function recursosPadrao(): RecursosDaClinica {
  return Object.fromEntries(
    NOMES_DOS_RECURSOS.map((nome) => [nome, RECURSOS[nome].padrao]),
  ) as RecursosDaClinica;
}

/**
 * Le o JSON guardado na clinica. Leniente: chave desconhecida ou valor que nao
 * e booleano ficam no padrao, para um JSON estranho no banco nao mudar o que a
 * clinica recebe.
 */
export function recursosDaClinica(valor: unknown): RecursosDaClinica {
  const recursos = recursosPadrao();

  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) {
    return recursos;
  }

  for (const [nome, ligado] of Object.entries(
    valor as Record<string, unknown>,
  )) {
    if (ehRecurso(nome) && typeof ligado === 'boolean') {
      recursos[nome] = ligado;
    }
  }

  return recursos;
}

/**
 * Validacao estrita da alteracao vinda do painel: so chaves conhecidas, so
 * booleanos. Pode ser parcial (so o que mudou). Devolve o motivo, ou `null`.
 */
export function problemaNosRecursos(valor: unknown): string | null {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) {
    return 'Informe os recursos como um objeto';
  }

  for (const [nome, ligado] of Object.entries(
    valor as Record<string, unknown>,
  )) {
    if (!ehRecurso(nome)) {
      return `Recurso desconhecido: "${nome}"`;
    }

    if (typeof ligado !== 'boolean') {
      return `Informe "${nome}" como verdadeiro ou falso`;
    }
  }

  return null;
}
