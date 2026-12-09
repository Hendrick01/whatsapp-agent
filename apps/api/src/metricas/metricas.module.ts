import { Module } from '@nestjs/common';
import { CampanhasService } from './campanhas.service';
import { CustoMetaService } from './custo-meta.service';
import { MetricasController } from './metricas.controller';
import { MetricasService } from './metricas.service';

/**
 * Dashboard da ETP12, o cadastro de investimento que o ROI exige e o custo
 * das mensagens na Meta (Lote 1).
 */
@Module({
  controllers: [MetricasController],
  providers: [MetricasService, CampanhasService, CustoMetaService],
  exports: [MetricasService],
})
export class MetricasModule {}
