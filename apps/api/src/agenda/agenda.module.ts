import { Module } from '@nestjs/common';
import { RealtimeModule } from '../realtime/realtime.module';
import { AgendamentosController, DentistasController } from './agenda.controller';
import { AgendamentosService } from './agendamentos.service';
import { DentistasService } from './dentistas.service';

/**
 * Agenda (ETP1): consulta marcada, comparecimento registrado e reagendamento,
 * mais o cadastro de dentistas que a agenda e as metricas da ETP12 usam.
 */
@Module({
  imports: [RealtimeModule],
  controllers: [AgendamentosController, DentistasController],
  providers: [AgendamentosService, DentistasService],
  exports: [AgendamentosService, DentistasService],
})
export class AgendaModule {}
