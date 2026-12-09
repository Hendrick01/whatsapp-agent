import { Global, Module } from '@nestjs/common';
import { RecursosService } from './recursos.service';

/**
 * Chaves liga/desliga por clinica (Lote 2). Global porque cada peca que pode
 * ser ligada por clinica — automacoes, envio, fila — precisa perguntar.
 */
@Global()
@Module({
  providers: [RecursosService],
  exports: [RecursosService],
})
export class RecursosModule {}
