import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado, UsuarioPublico } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import { AtualizarUsuarioDto, CriarUsuarioDto } from './usuarios.dto';
import { UsuariosService } from './usuarios.service';

@Controller('usuarios')
export class UsuariosController {
  constructor(private readonly usuarios: UsuariosService) {}

  @Get()
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
  listar(@UsuarioAtual() autor: UsuarioAutenticado): Promise<UsuarioPublico[]> {
    return this.usuarios.listar(autor);
  }

  @Post()
  @Roles(PapelUsuario.ADMIN)
  criar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Body() dto: CriarUsuarioDto,
  ): Promise<UsuarioPublico> {
    return this.usuarios.criar(autor, dto);
  }

  /**
   * Reset de senha (Fase 14.5). Devolve a senha temporaria uma unica vez; o
   * usuario cai em sessao restrita ate troca-la.
   */
  @Post(':id/senha')
  @HttpCode(HttpStatus.OK)
  @Roles(PapelUsuario.ADMIN)
  resetarSenha(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ senhaTemporaria: string }> {
    return this.usuarios.resetarSenha(autor, id);
  }

  @Patch(':id')
  @Roles(PapelUsuario.ADMIN)
  atualizar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AtualizarUsuarioDto,
  ): Promise<UsuarioPublico> {
    return this.usuarios.atualizar(autor, id, dto);
  }
}
