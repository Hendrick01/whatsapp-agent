import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ASSISTENTE_QUEUE } from '../queue/queue.constants';
import { UnidadesModule } from '../unidades/unidades.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { RoteiroModule } from '../roteiro/roteiro.module';
import { EnvioModule } from '../whatsapp/envio.module';
import { AssistenteController } from './assistente.controller';
import { AssistenteFilaService } from './assistente-fila.service';
import { AssistenteProcessor } from './assistente.processor';
import { AssistenteService } from './assistente.service';
import { ConhecimentosController } from './conhecimentos.controller';
import { ConhecimentosService } from './conhecimentos.service';
import { EnsinamentosController } from './ensinamentos.controller';
import { EnsinamentosService } from './ensinamentos.service';
import { ModeloClient } from './modelo.client';

@Module({
  imports: [
    BullModule.registerQueue({ name: ASSISTENTE_QUEUE }),
    EnvioModule,
    RealtimeModule,
    RoteiroModule,
    UnidadesModule,
  ],
  controllers: [
    AssistenteController,
    ConhecimentosController,
    EnsinamentosController,
  ],
  providers: [
    AssistenteService,
    AssistenteFilaService,
    AssistenteProcessor,
    ConhecimentosService,
    EnsinamentosService,
    ModeloClient,
  ],
  exports: [AssistenteService, AssistenteFilaService],
})
export class AssistenteModule {}
