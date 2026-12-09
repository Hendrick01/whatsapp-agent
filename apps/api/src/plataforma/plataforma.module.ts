import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OperadorGuard } from './operador.guard';
import { PlataformaController } from './plataforma.controller';
import { PlataformaService } from './plataforma.service';

/** Cadastro de empresas e o que fica acima delas (Lote 8). */
@Module({
  imports: [AuthModule],
  controllers: [PlataformaController],
  providers: [PlataformaService, OperadorGuard],
})
export class PlataformaModule {}
