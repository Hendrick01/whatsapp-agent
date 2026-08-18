import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AUTOMACOES_QUEUE } from '../queue/queue.constants';
import { RealtimeModule } from '../realtime/realtime.module';
import { EnvioModule } from '../whatsapp/envio.module';
import { AutomacoesController } from './automacoes.controller';
import { AutomacoesProcessor } from './automacoes.processor';
import { AutomacoesService } from './automacoes.service';

/**
 * Motor de automacoes (ETP14): as quatro regras do plano, fixas no codigo, com
 * varredura periodica e envio por template aprovado.
 */
@Module({
  imports: [
    BullModule.registerQueue({ name: AUTOMACOES_QUEUE }),
    EnvioModule,
    RealtimeModule,
  ],
  controllers: [AutomacoesController],
  providers: [AutomacoesService, AutomacoesProcessor],
  exports: [AutomacoesService],
})
export class AutomacoesModule {}
