import { parseCorsOrigins } from './cors';
import { envSchema } from './env.validation';

export interface RedisConfig {
  host: string;
  port: number;
  password?: string;
}

export interface JwtConfig {
  secret: string;
  accessExpiresInMinutes: number;
  refreshExpiresInDays: number;
}

export interface AppConfig {
  env: string;
  port: number;
  corsOrigins: string[];
  database: { url: string };
  redis: RedisConfig;
  jwt: JwtConfig;
}

/**
 * Configuracao tipada exposta pelo ConfigService. Os defaults vivem so no
 * `envSchema` — aqui apenas mapeamos as variaveis para a forma que a aplicacao
 * consome.
 */
export const configuration = (): AppConfig => {
  const env = envSchema.parse(process.env);

  return {
    env: env.NODE_ENV,
    port: env.PORT,
    corsOrigins: parseCorsOrigins(env.CORS_ORIGINS),
    database: { url: env.DATABASE_URL },
    redis: {
      host: env.REDIS_HOST,
      port: env.REDIS_PORT,
      password: env.REDIS_PASSWORD || undefined,
    },
    jwt: {
      secret: env.JWT_SECRET,
      accessExpiresInMinutes: env.JWT_ACCESS_EXPIRES_IN_MINUTES,
      refreshExpiresInDays: env.JWT_REFRESH_EXPIRES_IN_DAYS,
    },
  };
};
