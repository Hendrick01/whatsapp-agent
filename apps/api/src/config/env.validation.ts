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

  // Meta WhatsApp Cloud API (ETP2/ETP5). Vazias sao aceitas em
  // desenvolvimento, mas nao ha caminho que aceite webhook sem assinatura: sem
  // META_APP_SECRET o endpoint responde 503. Em producao sao obrigatorias.
  META_APP_SECRET: z.string().default(''),
  META_VERIFY_TOKEN: z.string().default(''),
  META_ACCESS_TOKEN: z.string().default(''),
  META_PHONE_NUMBER_ID: z.string().default(''),
  META_WABA_ID: z.string().default(''),

  // Interruptor de operacao das automacoes da ETP14. Existe para a clinica
  // pausar os disparos (e o custo por mensagem da Meta) sem precisar de deploy —
  // e nao para configurar regras, que seguem fixas no codigo.
  AUTOMACOES_ATIVAS: z.enum(['true', 'false']).default('true'),
});

/** Variaveis da Meta sem as quais a integracao nao funciona em producao. */
const META_OBRIGATORIAS_EM_PRODUCAO = [
  'META_APP_SECRET',
  'META_VERIFY_TOKEN',
  'META_ACCESS_TOKEN',
  'META_PHONE_NUMBER_ID',
] as const;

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

  // Em producao a integracao com a Meta nao pode subir pela metade: um webhook
  // sem segredo configurado seria porta aberta, e um token ausente so apareceria
  // na primeira tentativa de envio.
  if (parsed.data.NODE_ENV === 'production') {
    const faltando = META_OBRIGATORIAS_EM_PRODUCAO.filter(
      (chave) => !parsed.data[chave],
    );

    if (faltando.length > 0) {
      throw new Error(
        `Variaveis de ambiente invalidas:\n${faltando
          .map((chave) => `  - ${chave}: obrigatoria quando NODE_ENV=production`)
          .join('\n')}`,
      );
    }
  }

  return { ...raw, ...parsed.data };
}
