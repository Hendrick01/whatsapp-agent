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
import { UsuarioAutenticado, UsuarioPublico } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import { AtualizarUsuarioDto, CriarUsuarioDto } from './usuarios.dto';
import {
  UsuarioAtualizado,
  UsuarioDaEquipe,
  UsuariosService,
} from './usuarios.service';

@Controller('usuarios')
export class UsuariosController {
  constructor(private readonly usuarios: UsuariosService) {}

  @Get()
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
  listar(@UsuarioAtual() autor: UsuarioAutenticado): Promise<UsuarioDaEquipe[]> {
    return this.usuarios.listar(autor);
  }

  /** Devolve a senha temporaria uma unica vez, como o reset (Lote 15). */
  @Post()
  @Roles(PapelUsuario.ADMIN)
  criar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Body() dto: CriarUsuarioDto,
  ): Promise<{ usuario: UsuarioPublico; senhaTemporaria: string }> {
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

  /**
   * Libera a conta barrada pelo limite de tentativas (Fase 14.5). Supervisor
   * tambem pode: quem percebe o atendente travado no meio do turno e quem esta
   * do lado dele, e o admin pode nao estar na clinica.
   */
  @Delete(':id/bloqueio')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
  liberarBloqueio(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.usuarios.liberarBloqueio(autor, id);
  }

  @Patch(':id')
  @Roles(PapelUsuario.ADMIN)
  atualizar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AtualizarUsuarioDto,
  ): Promise<UsuarioAtualizado> {
    return this.usuarios.atualizar(autor, id, dto);
  }
}
