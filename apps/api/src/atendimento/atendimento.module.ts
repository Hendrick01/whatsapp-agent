import { Module } from '@nestjs/common';
import { AssistenteModule } from '../assistente/assistente.module';
import { FilaModule } from '../fila/fila.module';
import { MidiaModule } from '../midia/midia.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { RoteiroModule } from '../roteiro/roteiro.module';
import { UnidadesModule } from '../unidades/unidades.module';
import { EnvioModule } from '../whatsapp/envio.module';
import { EntradaService } from './entrada.service';
import { IdentificacaoService } from './identificacao.service';
import { TriagemService } from './triagem.service';

/**
 * Dominio do atendimento: identificacao do lead e atribuicao de origem
 * (ETP5/ETP10) mais a triagem automatica do bot (ETP11). Fila, painel e kanban
 * vem nas Fases 7 a 9.
 */
@Module({
  imports: [
    RealtimeModule,
    EnvioModule,
    FilaModule,
    MidiaModule,
    RoteiroModule,
    AssistenteModule,
    UnidadesModule,
  ],
  providers: [IdentificacaoService, TriagemService, EntradaService],
  exports: [EntradaService, IdentificacaoService, TriagemService],
})
export class AtendimentoModule {}
