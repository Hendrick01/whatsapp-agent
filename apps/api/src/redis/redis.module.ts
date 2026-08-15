import {
  Global,
  Inject,
  Logger,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { RedisConfig } from '../config/configuration';

export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService): Redis => {
        const { host, port, password } =
          config.getOrThrow<RedisConfig>('redis');
        const logger = new Logger('RedisModule');

        const client = new Redis({
          host,
          port,
          password,
          // Exigido pelo BullMQ, que reconecta por conta propria.
          maxRetriesPerRequest: null,
        });

        client.on('ready', () => logger.log('Conectado ao Redis'));
        client.on('error', (error: Error) =>
          logger.error(`Erro no Redis: ${error.message}`),
        );

        return client;
      },
    },
  ],
  exports: [REDIS_CLIENT],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS_CLIENT) private readonly client: Redis) {}

  async onApplicationShutdown(): Promise<void> {
    await this.client.quit();
  }
}
