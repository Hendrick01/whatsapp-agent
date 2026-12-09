import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import { UnidadesService } from '../unidades/unidades.service';
import { AlterarAssistenteDto, TesteDaSecretariaDto } from './assistente.dto';
import {
  AssistenteService,
  Comparacao,
  PainelDoAssistente,
  ResultadoDoTeste,
  SugestaoPublica,
} from './assistente.service';

/**
 * Assistente de IA (Lote 3). Configuracao e comparacao sao de quem cuida da
 * clinica; as sugestoes de uma conversa, de quem atende.
 */
@Controller('assistente')
export class AssistenteController {
  constructor(
    private readonly assistente: AssistenteService,
    private readonly unidades: UnidadesService,
  ) {}

  @Get()
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
  painel(
    @UsuarioAtual() autor: UsuarioAutenticado,
  ): Promise<PainelDoAssistente> {
    return this.assistente.painel(autor);
  }

  @Put()
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
  alterar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Body() dto: AlterarAssistenteDto,
  ): Promise<PainelDoAssistente> {
    return this.assistente.alterar(autor, dto);
  }

  @Get('comparacao')
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
  comparacao(@UsuarioAtual() autor: UsuarioAutenticado): Promise<Comparacao> {
    return this.assistente.comparacao(autor);
  }

  /** Lote 6: pergunta de teste; nada é enviado nem gravado. */
  @Post('teste')
  @HttpCode(HttpStatus.OK)
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
  testar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Body() dto: TesteDaSecretariaDto,
  ): Promise<ResultadoDoTeste> {
    return this.assistente.testar(autor, dto.pergunta);
  }

  @Get('conversas/:conversaId/sugestoes')
  async daConversa(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('conversaId', ParseUUIDPipe) conversaId: string,
  ): Promise<SugestaoPublica[]> {
    // Sugestoes de conversa de outra unidade ficam de fora (Lote 5).
    await this.unidades.conferirConversa(autor, conversaId);
    return this.assistente.daConversa(autor, conversaId);
  }
}
