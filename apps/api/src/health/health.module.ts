import { Module } from '@nestjs/common';
import { QueueModule } from '../queue/queue.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { HealthController } from './health.controller';

@Module({
  imports: [QueueModule, WhatsappModule],
  controllers: [HealthController],
})
export class HealthModule {}
