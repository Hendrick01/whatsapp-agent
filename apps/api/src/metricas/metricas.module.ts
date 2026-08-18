import { Module } from '@nestjs/common';
import { CampanhasService } from './campanhas.service';
import { MetricasController } from './metricas.controller';
import { MetricasService } from './metricas.service';

/** Dashboard da ETP12 e o cadastro de investimento que o ROI exige. */
@Module({
  controllers: [MetricasController],
  providers: [MetricasService, CampanhasService],
  exports: [MetricasService],
})
export class MetricasModule {}
