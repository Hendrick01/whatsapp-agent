import { Module } from '@nestjs/common';
import { RealtimeModule } from '../realtime/realtime.module';
import { TemplatesModule } from '../templates/templates.module';
import { EnvioModule } from '../whatsapp/envio.module';
import { ConversasController } from './conversas.controller';
import { ConversasService } from './conversas.service';

/** Painel de conversas (ETP6): leitura das tres colunas e resposta ao paciente. */
@Module({
  imports: [EnvioModule, RealtimeModule, TemplatesModule],
  controllers: [ConversasController],
  providers: [ConversasService],
  exports: [ConversasService],
})
export class ConversasModule {}
