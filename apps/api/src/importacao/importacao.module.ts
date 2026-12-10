import { Module } from '@nestjs/common';
import { ImportacaoService } from './importacao.service';

/** Importacao de quem vem de outra plataforma (Lote 10). */
@Module({
  providers: [ImportacaoService],
  exports: [ImportacaoService],
})
export class ImportacaoModule {}
