import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import { AtualizarUnidadeDto, CriarUnidadeDto } from './unidades.dto';
import { UnidadePublica, UnidadesService } from './unidades.service';

/**
 * Unidades da clinica (Lote 5). Quem atende le, para saber de que unidade e
 * cada conversa; so a administracao cadastra, porque a unidade decide quem ve
 * quais conversas. Nao ha DELETE: desativar guarda o historico.
 */
@Controller('unidades')
@Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR, PapelUsuario.ATENDENTE)
export class UnidadesController {
  constructor(private readonly unidades: UnidadesService) {}

  @Get()
  listar(@UsuarioAtual() autor: UsuarioAutenticado): Promise<UnidadePublica[]> {
    return this.unidades.listar(autor);
  }

  @Post()
  @Roles(PapelUsuario.ADMIN)
  criar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Body() dto: CriarUnidadeDto,
  ): Promise<UnidadePublica> {
    return this.unidades.criar(autor, dto);
  }

  @Patch(':id')
  @Roles(PapelUsuario.ADMIN)
  atualizar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AtualizarUnidadeDto,
  ): Promise<UnidadePublica> {
    return this.unidades.atualizar(autor, id, dto);
  }
}
