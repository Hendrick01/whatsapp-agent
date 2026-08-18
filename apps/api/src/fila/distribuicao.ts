/**
 * Distribuicao automatica de conversas (ETP9).
 *
 * Modelo hibrido travado no plano: o sistema **sugere** a conversa para o
 * atendente com menos carga, mas quem atende ainda clica em "assumir" (ETP8).
 * A sugestao existe para orientar, nao para reservar — duas pessoas respondendo
 * o mesmo paciente e o problema que o claim manual evita.
 *
 * Funcao pura, sem banco: a regra de balanceamento e o que precisa de teste, e
 * ela nao depende de como as cargas foram contadas.
 */

export interface CandidatoDistribuicao {
  usuarioId: string;
  /** Conversas ativas (EM_ATENDIMENTO) hoje nas maos desse atendente. */
  carga: number;
  /** Sugestoes ainda nao assumidas contam como carga futura. */
  sugestoes?: number;
}

/**
 * Escolhe o atendente com menos conversas ativas. Sugestoes pendentes entram na
 * conta para que varias conversas chegando juntas nao caiam todas na mesma
 * pessoa antes de qualquer uma ser assumida.
 *
 * Empate e resolvido pelo `usuarioId` — criterio arbitrario, mas estavel: o
 * mesmo estado sempre produz a mesma sugestao, o que torna o comportamento
 * previsivel para quem depura.
 */
export function escolherAtendente(
  candidatos: CandidatoDistribuicao[],
): string | undefined {
  if (candidatos.length === 0) {
    return undefined;
  }

  return [...candidatos]
    .sort((a, b) => {
      const cargaA = a.carga + (a.sugestoes ?? 0);
      const cargaB = b.carga + (b.sugestoes ?? 0);

      if (cargaA !== cargaB) {
        return cargaA - cargaB;
      }

      return a.usuarioId.localeCompare(b.usuarioId);
    })[0]
    .usuarioId;
}
