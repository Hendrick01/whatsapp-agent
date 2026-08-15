export function parseCorsOrigins(value: string): string[] {
  return value
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

/**
 * Origens lidas direto do ambiente.
 *
 * O decorator `@WebSocketGateway` e avaliado na importacao do modulo, antes de
 * o ConfigService existir, entao o gateway precisa desta leitura direta.
 */
export function corsOriginsFromEnv(): string[] {
  return parseCorsOrigins(process.env.CORS_ORIGINS ?? 'http://localhost:5173');
}
