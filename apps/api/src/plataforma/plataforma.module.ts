import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ImportacaoModule } from '../importacao/importacao.module';
import { FETCH_META } from '../whatsapp/meta-api.client';
import { OperadorGuard } from './operador.guard';
import { PlataformaController } from './plataforma.controller';
import { PlataformaService } from './plataforma.service';
import { UsoDaPlataformaService } from './uso.service';
import { WhatsappDaEmpresaService } from './whatsapp-da-empresa.service';

/**
 * Cadastro de empresas e o que fica acima delas (Lote 8; uso e custo, Lote 9;
 * importacao de outra plataforma, Lote 10).
 */
@Module({
  imports: [AuthModule, ImportacaoModule],
  controllers: [PlataformaController],
  providers: [
    PlataformaService,
    UsoDaPlataformaService,
    WhatsappDaEmpresaService,
    OperadorGuard,
    // A conferencia com a Meta usa o `fetch` por injecao, como o envio.
    { provide: FETCH_META, useValue: globalThis.fetch.bind(globalThis) },
  ],
})
export class PlataformaModule {}
