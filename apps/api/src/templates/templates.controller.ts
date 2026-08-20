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
import { AtualizarTemplateDto, CriarTemplateDto } from './templates.dto';
import { TemplateDoPainel, TemplatesService } from './templates.service';

/**
 * Templates da Meta (ETP2/ETP14).
 *
 * Leitura e de todo o atendimento porque o atendente precisa da lista para
 * enviar um template quando a janela de 24h fecha; escrita e de ADMIN e
 * SUPERVISOR, porque mexer no texto muda o que sai em nome da clinica e,
 * no caso dos templates de automacao, o que e disparado sozinho.
 */
@Controller('templates')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  @Roles(
    PapelUsuario.ADMIN,
    PapelUsuario.SUPERVISOR,
    PapelUsuario.ATENDENTE,
  )
  listar(
    @UsuarioAtual() autor: UsuarioAutenticado,
  ): Promise<TemplateDoPainel[]> {
    return this.templates.listar(autor.clinicaId);
  }

  @Post()
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
  criar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Body() dto: CriarTemplateDto,
  ): Promise<TemplateDoPainel> {
    return this.templates.criar(autor.clinicaId, dto);
  }

  @Patch(':id')
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
  atualizar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AtualizarTemplateDto,
  ): Promise<TemplateDoPainel> {
    return this.templates.atualizar(autor.clinicaId, id, dto);
  }

  @Delete(':id')
  @Roles(PapelUsuario.ADMIN)
  @HttpCode(HttpStatus.NO_CONTENT)
  remover(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.templates.remover(autor.clinicaId, id);
  }
}
