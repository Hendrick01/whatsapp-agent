import { Controller, Get, Post } from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { Roles } from '../auth/decorators';
import { AutomacoesService, ResultadoDaVarredura } from './automacoes.service';
import { Regra, REGRAS } from './regras';

/** Automacoes da ETP14: regras fixas no codigo, varredura periodica. */
@Controller('automacoes')
export class AutomacoesController {
  constructor(private readonly automacoes: AutomacoesService) {}

  /**
   * O que esta automatizado hoje. Existe para a clinica saber o que o sistema
   * dispara em nome dela sem precisar ler o codigo.
   */
  @Get()
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR, PapelUsuario.ATENDENTE)
  regras(): { ativas: boolean; regras: Regra[] } {
    return { ativas: this.automacoes.ativas, regras: REGRAS };
  }

  /**
   * Roda a varredura na hora. O job periodico chama o mesmo servico; o endpoint
   * existe para operar e para o teste ponta a ponta nao depender do relogio.
   */
  @Post('executar')
  @Roles(PapelUsuario.ADMIN)
  executar(): Promise<ResultadoDaVarredura> {
    return this.automacoes.executar();
  }
}
