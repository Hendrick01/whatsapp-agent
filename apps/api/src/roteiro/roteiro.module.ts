import { Module } from '@nestjs/common';
import { RoteiroController } from './roteiro.controller';
import { RoteiroService } from './roteiro.service';

/** Textos, lista de servicos e rotulo da lista do bot, por clinica (Lote 3). */
@Module({
  controllers: [RoteiroController],
  providers: [RoteiroService],
  exports: [RoteiroService],
})
export class RoteiroModule {}
