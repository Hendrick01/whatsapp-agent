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
import { IsBoolean, IsOptional, IsString } from 'class-validator';
import { UsuarioAutenticado } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import {
  EnsinamentoPublico,
  EnsinamentosService,
} from './ensinamentos.service';

/** Criacao e edicao; tamanho e obrigatoriedade em `problemaNoEnsinamento`. */
export class EnsinamentoDto {
  @IsOptional()
  @IsString()
  texto?: string;

  @IsOptional()
  @IsBoolean()
  ativo?: boolean;
}

/** Como a secretaria de IA deve atender (Lote 6). */
@Controller('assistente/ensinamentos')
@Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
export class EnsinamentosController {
  constructor(private readonly ensinamentos: EnsinamentosService) {}

  @Get()
  listar(
    @UsuarioAtual() autor: UsuarioAutenticado,
  ): Promise<EnsinamentoPublico[]> {
    return this.ensinamentos.listar(autor);
  }

  @Post()
  criar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Body() dto: EnsinamentoDto,
  ): Promise<EnsinamentoPublico> {
    return this.ensinamentos.criar(autor, dto);
  }

  @Patch(':id')
  atualizar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EnsinamentoDto,
  ): Promise<EnsinamentoPublico> {
    return this.ensinamentos.atualizar(autor, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  apagar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.ensinamentos.apagar(autor, id);
  }
}
