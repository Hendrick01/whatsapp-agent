import { Controller, Get, Post } from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import { RecursosService } from '../recursos/recursos.service';
import { AutomacoesService, ResultadoDaVarredura } from './automacoes.service';
import { Regra, REGRAS } from './regras';

/** Automacoes da ETP14: regras fixas no codigo, varredura periodica. */
@Controller('automacoes')
export class AutomacoesController {
  constructor(
    private readonly automacoes: AutomacoesService,
    private readonly recursos: RecursosService,
  ) {}

  /**
   * O que esta automatizado hoje. Existe para a clinica saber o que o sistema
   * dispara em nome dela sem precisar ler o codigo.
   */
  @Get()
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR, PapelUsuario.ATENDENTE)
  async regras(@UsuarioAtual() autor: UsuarioAutenticado): Promise<{
    ativas: boolean;
    /** Chave da clinica (Lote 2); so vale com `ativas` tambem ligado. */
    ativasNaClinica: boolean;
    regras: Regra[];
  }> {
    return {
      ativas: this.automacoes.ativas,
      ativasNaClinica: await this.recursos.ligado(
        autor.clinicaId,
        'automacoes',
      ),
      regras: REGRAS,
    };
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
