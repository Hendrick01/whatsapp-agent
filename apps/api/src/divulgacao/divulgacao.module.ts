import { Module } from '@nestjs/common';
import { EnvioModule } from '../whatsapp/envio.module';
import { DivulgacaoController } from './divulgacao.controller';
import { DivulgacaoService } from './divulgacao.service';

@Module({
  // EnvioModule entra pelo MetaApiClient, que sabe o numero registrado.
  imports: [EnvioModule],
  controllers: [DivulgacaoController],
  providers: [DivulgacaoService],
})
export class DivulgacaoModule {}
