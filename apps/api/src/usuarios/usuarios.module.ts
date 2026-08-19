import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { UsuariosController } from './usuarios.controller';
import { UsuariosService } from './usuarios.service';

@Module({
  // AuthModule entra pelo DoisFatoresService: a listagem de usuarios precisa
  // dizer quem ja ativou o 2FA e quem ainda deve (ETP15).
  imports: [AuthModule],
  controllers: [UsuariosController],
  providers: [UsuariosService],
})
export class UsuariosModule {}
