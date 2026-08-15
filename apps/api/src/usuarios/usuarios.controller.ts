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
