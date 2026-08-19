import { Global, Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { AuditoriaController } from './auditoria.controller';
import { AuditoriaExceptionFilter } from './auditoria.filter';
import { AuditoriaInterceptor } from './auditoria.interceptor';
import { AuditoriaService } from './auditoria.service';

/**
 * Trilha de auditoria da ETP15. Global e com o interceptor registrado em
 * `APP_INTERCEPTOR` pelo mesmo motivo do guard da Fase 2: rota nova nasce
 * auditada, e esquecer de anotar um controller nao abre buraco na trilha.
 */
@Global()
@Module({
  controllers: [AuditoriaController],
  providers: [
    AuditoriaService,
    { provide: APP_INTERCEPTOR, useClass: AuditoriaInterceptor },
    // O filtro cobre o que o interceptor nao alcanca: a recusa do guard.
    { provide: APP_FILTER, useClass: AuditoriaExceptionFilter },
  ],
  exports: [AuditoriaService],
})
export class AuditoriaModule {}
