import { Module } from '@nestjs/common';
import { AssistenteModule } from '../assistente/assistente.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { TemplatesModule } from '../templates/templates.module';
import { EnvioModule } from '../whatsapp/envio.module';
import { MidiaModule } from '../midia/midia.module';
import { ConversasController } from './conversas.controller';
import { UnidadesModule } from '../unidades/unidades.module';
import { ConversasService } from './conversas.service';

/** Painel de conversas (ETP6): leitura das tres colunas e resposta ao paciente. */
@Module({
  // MidiaModule entra pelo envio de arquivo do atendente (Lote 2).
  // AssistenteModule entra pela comparacao sugestao x resposta (Lote 3).
  imports: [
    EnvioModule,
    RealtimeModule,
    TemplatesModule,
    MidiaModule,
    AssistenteModule,
    UnidadesModule,
  ],
  controllers: [ConversasController],
  providers: [ConversasService],
  exports: [ConversasService],
})
export class ConversasModule {}
