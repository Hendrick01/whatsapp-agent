import { Module } from '@nestjs/common';
import { RealtimeModule } from '../realtime/realtime.module';
import { TemplatesModule } from '../templates/templates.module';
import { EnvioModule } from '../whatsapp/envio.module';
import { MidiaModule } from '../midia/midia.module';
import { ConversasController } from './conversas.controller';
import { ConversasService } from './conversas.service';

/** Painel de conversas (ETP6): leitura das tres colunas e resposta ao paciente. */
@Module({
  // MidiaModule entra pelo envio de arquivo do atendente (Lote 2).
  imports: [EnvioModule, RealtimeModule, TemplatesModule, MidiaModule],
  controllers: [ConversasController],
  providers: [ConversasService],
  exports: [ConversasService],
})
export class ConversasModule {}
