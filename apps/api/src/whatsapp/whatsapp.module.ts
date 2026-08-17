import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { WHATSAPP_QUEUE } from '../queue/queue.constants';
import { RealtimeModule } from '../realtime/realtime.module';
import { AssinaturaMetaGuard } from './assinatura.guard';
import { WebhookController } from './webhook.controller';
import { WebhookService } from './webhook.service';
import { WhatsappQueueService } from './whatsapp-queue.service';
import { WhatsappProcessor } from './whatsapp.processor';

/**
 * Integracao com a Meta Cloud API (ETP2/ETP5). Nesta fase, so a ponta de
 * entrada: webhook verificado, deduplicado e enfileirado. O envio de mensagem
 * entra junto com a triagem do chatbot (Fase 6).
 */
@Module({
  imports: [
    // A conexao com o Redis ja foi configurada por BullModule.forRootAsync no
    // QueueModule; aqui basta registrar a fila.
    BullModule.registerQueue({ name: WHATSAPP_QUEUE }),
    RealtimeModule,
  ],
  controllers: [WebhookController],
  providers: [
    WebhookService,
    WhatsappQueueService,
    WhatsappProcessor,
    AssinaturaMetaGuard,
  ],
  exports: [WhatsappQueueService],
})
export class WhatsappModule {}
