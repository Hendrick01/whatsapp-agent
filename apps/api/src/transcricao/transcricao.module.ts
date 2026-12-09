import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TRANSCRICAO_QUEUE } from '../queue/queue.constants';
import { RealtimeModule } from '../realtime/realtime.module';
import { TranscricaoClient } from './transcricao.client';
import { TranscricaoProcessor } from './transcricao.processor';
import { TranscricaoService } from './transcricao.service';

/**
 * Transcricao de audio (Lote 3). Nao importa o MidiaModule: le o arquivo pela
 * pasta configurada, e quem chama apos o download e o worker de midia.
 */
@Module({
  imports: [
    BullModule.registerQueue({ name: TRANSCRICAO_QUEUE }),
    RealtimeModule,
  ],
  providers: [TranscricaoService, TranscricaoClient, TranscricaoProcessor],
  exports: [TranscricaoService],
})
export class TranscricaoModule {}
