import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import {
  AtualizarRespostaRapidaDto,
  CriarRespostaRapidaDto,
} from './respostas-rapidas.dto';
import {
  RespostaRapidaPublica,
  RespostasRapidasService,
} from './respostas-rapidas.service';

/** Respostas prontas com /atalho (Lote 2). Quem atende le; supervisao edita. */
@Controller('respostas-rapidas')
@Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR, PapelUsuario.ATENDENTE)
export class RespostasRapidasController {
  constructor(private readonly respostas: RespostasRapidasService) {}

  @Get()
  listar(
    @UsuarioAtual() autor: UsuarioAutenticado,
  ): Promise<RespostaRapidaPublica[]> {
    return this.respostas.listar(autor);
  }

  @Post()
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
  criar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Body() dto: CriarRespostaRapidaDto,
  ): Promise<RespostaRapidaPublica> {
    return this.respostas.criar(autor, dto);
  }

  @Patch(':id')
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
  atualizar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AtualizarRespostaRapidaDto,
  ): Promise<RespostaRapidaPublica> {
    return this.respostas.atualizar(autor, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
  remover(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.respostas.remover(autor, id);
  }
}
