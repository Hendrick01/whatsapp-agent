import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import { ConhecimentoDto } from './conhecimentos.dto';
import {
  ConhecimentoPublico,
  ConhecimentosService,
} from './conhecimentos.service';

/**
 * O que a secretária de IA sabe da empresa (Lote 6). Quem cuida do
 * atendimento cadastra; atendente não, para a base não virar rascunho.
 */
@Controller('assistente/conhecimentos')
@Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
export class ConhecimentosController {
  constructor(private readonly conhecimentos: ConhecimentosService) {}

  @Get()
  listar(
    @UsuarioAtual() autor: UsuarioAutenticado,
  ): Promise<ConhecimentoPublico[]> {
    return this.conhecimentos.listar(autor);
  }

  @Post()
  criar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Body() dto: ConhecimentoDto,
  ): Promise<ConhecimentoPublico> {
    return this.conhecimentos.criar(autor, dto);
  }

  @Patch(':id')
  atualizar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConhecimentoDto,
  ): Promise<ConhecimentoPublico> {
    return this.conhecimentos.atualizar(autor, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  apagar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.conhecimentos.apagar(autor, id);
  }
}
