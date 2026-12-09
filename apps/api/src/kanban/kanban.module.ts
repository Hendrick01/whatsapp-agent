import { Module } from '@nestjs/common';
import { RealtimeModule } from '../realtime/realtime.module';
import { UnidadesModule } from '../unidades/unidades.module';
import { KanbanController } from './kanban.controller';
import { KanbanService } from './kanban.service';

/** Kanban do funil (ETP7): quadro por `status_funil` e movimentacao manual. */
@Module({
  // Quem atende uma unidade ve so os pacientes dela (Lote 5).
  imports: [RealtimeModule, UnidadesModule],
  controllers: [KanbanController],
  providers: [KanbanService],
  exports: [KanbanService],
})
export class KanbanModule {}
