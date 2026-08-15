import { z } from 'zod';

/**
 * Contrato das variaveis de ambiente e unica fonte de defaults da aplicacao.
 * Se algo obrigatorio faltar, a API falha no boot com uma mensagem clara em
 * vez de quebrar em runtime na primeira requisicao.
 */
export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3000),

  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL e obrigatoria')
    .refine((value) => value.startsWith('postgres'), {
      message: 'DATABASE_URL deve apontar para um banco postgres',
    }),

  REDIS_HOST: z.string().min(1).default('localhost'),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_PASSWORD: z.string().optional(),

  CORS_ORIGINS: z.string().default('http://localhost:5173'),

  JWT_SECRET: z
    .string()
    .min(32, 'JWT_SECRET precisa de pelo menos 32 caracteres'),
  JWT_ACCESS_EXPIRES_IN_MINUTES: z.coerce.number().int().positive().default(15),
  JWT_REFRESH_EXPIRES_IN_DAYS: z.coerce.number().int().positive().default(7),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Usado pelo `ConfigModule.validate`. Devolve o ambiente validado sem descartar
 * as chaves fora do schema (META_*), que seguem acessiveis pelo ConfigService
 * ate ganharem suas proprias fases.
 */
export function validateEnv(
  raw: Record<string, unknown>,
): Record<string, unknown> {
  const parsed = envSchema.safeParse(raw);

  if (!parsed.success) {
    const detalhes = parsed.error.issues
      .map(
        (issue) => `  - ${issue.path.join('.') || '(raiz)'}: ${issue.message}`,
      )
      .join('\n');
    throw new Error(`Variaveis de ambiente invalidas:\n${detalhes}`);
  }

  return { ...raw, ...parsed.data };
}
