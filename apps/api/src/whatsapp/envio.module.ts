import { Module } from '@nestjs/common';
import { RealtimeModule } from '../realtime/realtime.module';
import { EnvioService } from './envio.service';
import { CredenciaisMetaService } from './credenciais-meta.service';
import { FETCH_META, MetaApiClient } from './meta-api.client';

/**
 * Envio pela Cloud API, separado do `WhatsappModule` (que recebe o webhook) para
 * quebrar o ciclo: o webhook depende do atendimento, e o atendimento depende do
 * envio.
 */
@Module({
  imports: [RealtimeModule],
  providers: [
    CredenciaisMetaService,
    MetaApiClient,
    EnvioService,
    // O `fetch` global entra por injecao para que o teste possa substitui-lo sem
    // mexer em variavel global do processo.
    { provide: FETCH_META, useValue: globalThis.fetch.bind(globalThis) },
  ],
  exports: [EnvioService, MetaApiClient],
})
export class EnvioModule {}
