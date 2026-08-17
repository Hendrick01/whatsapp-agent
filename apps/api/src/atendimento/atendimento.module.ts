import { Module } from '@nestjs/common';
import { RealtimeModule } from '../realtime/realtime.module';
import { IdentificacaoService } from './identificacao.service';

/**
 * Dominio do atendimento. Nesta fase, so a entrada: identificar o lead e
 * atribuir a origem (ETP5/ETP10). Fila, painel e kanban vem nas Fases 7 a 9.
 */
@Module({
  imports: [RealtimeModule],
  providers: [IdentificacaoService],
  exports: [IdentificacaoService],
})
export class AtendimentoModule {}
