import { validateEnv } from './env.validation';

const baseEnv = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db?schema=public',
  JWT_SECRET: 'x'.repeat(32),
};

describe('validateEnv', () => {
  it('aplica defaults quando as variaveis opcionais nao vem definidas', () => {
    const env = validateEnv({ ...baseEnv });

    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.REDIS_HOST).toBe('localhost');
    expect(env.REDIS_PORT).toBe(6379);
  });

  it('converte numeros que chegam como string do ambiente', () => {
    const env = validateEnv({ ...baseEnv, PORT: '8080', REDIS_PORT: '6380' });

    expect(env.PORT).toBe(8080);
    expect(env.REDIS_PORT).toBe(6380);
  });

  it('preserva variaveis fora do schema (META_*, JWT_*)', () => {
    const env = validateEnv({ ...baseEnv, META_APP_SECRET: 'abc' });

    expect(env.META_APP_SECRET).toBe('abc');
  });

  it('falha quando DATABASE_URL esta ausente', () => {
    expect(() => validateEnv({ JWT_SECRET: 'x'.repeat(32) })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('falha quando JWT_SECRET esta ausente', () => {
    expect(() => validateEnv({ DATABASE_URL: baseEnv.DATABASE_URL })).toThrow(
      /JWT_SECRET/,
    );
  });

  it('falha quando JWT_SECRET e curto demais', () => {
    expect(() => validateEnv({ ...baseEnv, JWT_SECRET: 'curto' })).toThrow(
      /32 caracteres/,
    );
  });

  it('usa 15 minutos e 7 dias como validade padrao dos tokens', () => {
    const env = validateEnv({ ...baseEnv });

    expect(env.JWT_ACCESS_EXPIRES_IN_MINUTES).toBe(15);
    expect(env.JWT_REFRESH_EXPIRES_IN_DAYS).toBe(7);
  });

  it('falha quando DATABASE_URL nao aponta para postgres', () => {
    expect(() =>
      validateEnv({ ...baseEnv, DATABASE_URL: 'mysql://localhost/db' }),
    ).toThrow(/postgres/);
  });

  it('falha quando NODE_ENV tem um valor inesperado', () => {
    expect(() => validateEnv({ ...baseEnv, NODE_ENV: 'homolog' })).toThrow(
      /NODE_ENV/,
    );
  });
});
