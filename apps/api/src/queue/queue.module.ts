import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { RedisConfig } from '../config/configuration';
import { RealtimeModule } from '../realtime/realtime.module';
import { SYSTEM_QUEUE } from './queue.constants';
import { SystemProcessor } from './system.processor';
import { SystemQueueService } from './system-queue.service';

@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: config.getOrThrow<RedisConfig>('redis'),
        defaultJobOptions: {
          removeOnComplete: 1000,
          removeOnFail: 5000,
        },
      }),
    }),
    BullModule.registerQueue({ name: SYSTEM_QUEUE }),
    RealtimeModule,
  ],
  providers: [SystemQueueService, SystemProcessor],
  exports: [SystemQueueService],
})
export class QueueModule {}
