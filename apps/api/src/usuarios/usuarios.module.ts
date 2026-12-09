import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { UnidadesModule } from '../unidades/unidades.module';
import { UsuariosController } from './usuarios.controller';
import { UsuariosService } from './usuarios.service';

@Module({
  // AuthModule entra pelo DoisFatoresService: a listagem de usuarios precisa
  // dizer quem ja ativou o 2FA e quem ainda deve (ETP15).
  // UnidadesModule confere as unidades de quem atende (Lote 5).
  // RealtimeModule troca de sala quem teve as unidades mudadas.
  imports: [AuthModule, UnidadesModule, RealtimeModule],
  controllers: [UsuariosController],
  providers: [UsuariosService],
})
export class UsuariosModule {}
