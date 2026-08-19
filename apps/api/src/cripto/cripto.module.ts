import { Global, Module } from '@nestjs/common';
import { CriptoService } from './cripto.service';

/**
 * Global porque a chave e uma so para o processo inteiro e quase todo modulo
 * que toca dado de paciente acaba precisando dela, direta ou indiretamente.
 */
@Global()
@Module({
  providers: [CriptoService],
  exports: [CriptoService],
})
export class CriptoModule {}
