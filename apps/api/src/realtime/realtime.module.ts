import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { UnidadesModule } from '../unidades/unidades.module';
import { RealtimeGateway } from './realtime.gateway';

@Module({
  // UnidadesModule decide quem recebe os eventos de cada conversa (Lote 5).
  imports: [AuthModule, UnidadesModule],
  providers: [RealtimeGateway],
  exports: [RealtimeGateway],
})
export class RealtimeModule {}
