import { Module } from '@nestjs/common';
import { ClinicaController } from './clinica.controller';
import { ClinicaService } from './clinica.service';

/** Configuracao da clinica: horario de atendimento, fuso e ids da Meta. */
@Module({
  controllers: [ClinicaController],
  providers: [ClinicaService],
  exports: [ClinicaService],
})
export class ClinicaModule {}
