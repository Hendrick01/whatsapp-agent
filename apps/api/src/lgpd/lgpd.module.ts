import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { MidiaModule } from '../midia/midia.module';
import { LGPD_QUEUE } from '../queue/queue.constants';
import { LgpdController } from './lgpd.controller';
import { LgpdProcessor } from './lgpd.processor';
import { LgpdService } from './lgpd.service';
import { ManutencaoService } from './manutencao.service';
import { TitularService } from './titular.service';

/**
 * Retencao, direito ao esquecimento e acesso de manutencao (ETP15); dados do
 * titular (Lote 11).
 */
@Module({
  // MidiaModule entra pela anonimizacao: limpar as colunas sem apagar os
  // arquivos deixaria a foto do paciente no disco (Fase 15).
  imports: [BullModule.registerQueue({ name: LGPD_QUEUE }), MidiaModule],
  controllers: [LgpdController],
  providers: [LgpdService, ManutencaoService, TitularService, LgpdProcessor],
  exports: [LgpdService, ManutencaoService, TitularService],
})
export class LgpdModule {}
