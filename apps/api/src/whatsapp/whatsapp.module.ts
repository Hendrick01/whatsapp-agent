import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AtendimentoModule } from '../atendimento/atendimento.module';
import { WHATSAPP_QUEUE } from '../queue/queue.constants';
import { RealtimeModule } from '../realtime/realtime.module';
import { TemplatesModule } from '../templates/templates.module';
import { AssinaturaMetaGuard } from './assinatura.guard';
import { WebhookController } from './webhook.controller';
import { WebhookService } from './webhook.service';
import { WhatsappQueueService } from './whatsapp-queue.service';
import { WhatsappProcessor } from './whatsapp.processor';

/**
 * Integracao com a Meta Cloud API (ETP2/ETP5): webhook verificado, deduplicado,
 * enfileirado e entregue ao dominio do atendimento. O envio de mensagem entra
 * junto com a triagem do chatbot (Fase 6).
 */
@Module({
  imports: [
    // A conexao com o Redis ja foi configurada por BullModule.forRootAsync no
    // QueueModule; aqui basta registrar a fila.
    BullModule.registerQueue({ name: WHATSAPP_QUEUE }),
    RealtimeModule,
    AtendimentoModule,
    // Notificacao de template do webhook atualiza o cadastro (Lote 1).
    TemplatesModule,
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
