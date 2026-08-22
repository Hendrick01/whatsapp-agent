import { Module } from '@nestjs/common';
import { MidiaModule } from '../midia/midia.module';
import { QueueModule } from '../queue/queue.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { HealthController } from './health.controller';

@Module({
  imports: [QueueModule, WhatsappModule, MidiaModule],
  controllers: [HealthController],
})
export class HealthModule {}
