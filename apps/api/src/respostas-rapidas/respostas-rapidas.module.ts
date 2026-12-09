import { Module } from '@nestjs/common';
import { RespostasRapidasController } from './respostas-rapidas.controller';
import { RespostasRapidasService } from './respostas-rapidas.service';

/** Respostas prontas chamadas com /atalho no painel (Lote 2). */
@Module({
  controllers: [RespostasRapidasController],
  providers: [RespostasRapidasService],
})
export class RespostasRapidasModule {}
