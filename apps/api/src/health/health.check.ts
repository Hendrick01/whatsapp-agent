export type Estado = 'up' | 'down';

export interface CheckResult {
  status: Estado;
  latenciaMs: number;
  erro?: string;
  detalhes?: Record<string, unknown>;
}

export const CHECK_TIMEOUT_MS = 3000;

/**
 * Executa uma verificacao de dependencia medindo a latencia e convertendo
 * qualquer falha (inclusive travamento) em um resultado `down`, para que uma
 * dependencia fora do ar nao derrube o healthcheck inteiro.
 */
export async function medirCheck(
  fn: () => Promise<Record<string, unknown> | void>,
  timeoutMs = CHECK_TIMEOUT_MS,
): Promise<CheckResult> {
  const inicio = Date.now();
  let timer: NodeJS.Timeout | undefined;

  try {
    const detalhes = await Promise.race([
      fn(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`timeout apos ${timeoutMs}ms`)),
          timeoutMs,
        );
      }),
    ]);

    return {
      status: 'up',
      latenciaMs: Date.now() - inicio,
      ...(detalhes ? { detalhes } : {}),
    };
  } catch (error) {
    return {
      status: 'down',
      latenciaMs: Date.now() - inicio,
      erro: error instanceof Error ? error.message : String(error),
    };
  } finally {
    // Sem isso cada checagem deixaria um timer pendurado no event loop.
    clearTimeout(timer);
  }
}
