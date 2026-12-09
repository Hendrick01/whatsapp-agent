import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { MIDIA_QUEUE } from '../queue/queue.constants';
import { UnidadesModule } from '../unidades/unidades.module';
import { TranscricaoModule } from '../transcricao/transcricao.module';
import { EnvioModule } from '../whatsapp/envio.module';
import { MidiaController } from './midia.controller';
import { MidiaProcessor } from './midia.processor';
import { MidiaQueueService } from './midia-queue.service';
import { MidiaService } from './midia.service';

@Module({
  // EnvioModule entra pelo MetaApiClient: quem sabe falar com a Graph e ele.
  // TranscricaoModule entra pelo audio que acabou de baixar (Lote 3).
  imports: [
    BullModule.registerQueue({ name: MIDIA_QUEUE }),
    EnvioModule,
    TranscricaoModule,
    UnidadesModule,
  ],
  controllers: [MidiaController],
  providers: [MidiaService, MidiaQueueService, MidiaProcessor],
  exports: [MidiaService, MidiaQueueService],
})
export class MidiaModule {}
