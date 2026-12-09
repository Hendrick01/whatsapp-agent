import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { FILA_QUEUE } from '../queue/queue.constants';
import { RealtimeModule } from '../realtime/realtime.module';
import { UnidadesModule } from '../unidades/unidades.module';
import { FilaController } from './fila.controller';
import { FilaProcessor } from './fila.processor';
import { FilaService } from './fila.service';

/**
 * Fila multiatendente (ETP8/ETP9): claim manual, auto-liberacao em 15 minutos,
 * distribuicao sugerida por carga e reatribuicao pela supervisao.
 */
@Module({
  imports: [
    BullModule.registerQueue({ name: FILA_QUEUE }),
    RealtimeModule,
    // Fila e sugestao respeitam a unidade de quem atende (Lote 5).
    UnidadesModule,
  ],
  controllers: [FilaController],
  providers: [FilaService, FilaProcessor],
  exports: [FilaService],
})
export class FilaModule {}
