import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { configuration } from './config/configuration';
import { validateEnv } from './config/env.validation';
import { HealthModule } from './health/health.module';
import { PrismaModule } from './prisma/prisma.module';
import { QueueModule } from './queue/queue.module';
import { RealtimeModule } from './realtime/realtime.module';
import { RedisModule } from './redis/redis.module';
import { SystemModule } from './system/system.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      // Dentro do docker as variaveis vem do compose; fora dele, do .env da raiz.
      envFilePath: ['.env', '../../.env'],
      validate: validateEnv,
      load: [configuration],
    }),
    PrismaModule,
    RedisModule,
    RealtimeModule,
    QueueModule,
    HealthModule,
    SystemModule,
  ],
})
export class AppModule {}
