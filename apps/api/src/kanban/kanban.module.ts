import { Module } from '@nestjs/common';
import { RealtimeModule } from '../realtime/realtime.module';
import { KanbanController } from './kanban.controller';
import { KanbanService } from './kanban.service';

/** Kanban do funil (ETP7): quadro por `status_funil` e movimentacao manual. */
@Module({
  imports: [RealtimeModule],
  controllers: [KanbanController],
  providers: [KanbanService],
  exports: [KanbanService],
})
export class KanbanModule {}
