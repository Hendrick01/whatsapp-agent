import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
} from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import { BaseDaEdicaoDto, SalvarRoteiroDto } from './roteiro.dto';
import { RoteiroDoBot } from './roteiro';
import {
  RoteiroPublico,
  RoteiroService,
  VersaoPublica,
} from './roteiro.service';

/**
 * Roteiro do bot (Lote 3). Quem cuida da clinica edita; atendente nao, pelo
 * mesmo motivo do card Clinica: o texto sai em nome da clinica inteira.
 */
@Controller('roteiro')
@Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
export class RoteiroController {
  constructor(private readonly roteiro: RoteiroService) {}

  @Get()
  atual(@UsuarioAtual() autor: UsuarioAutenticado): Promise<RoteiroPublico> {
    return this.roteiro.atual(autor);
  }

  @Get('historico')
  historico(
    @UsuarioAtual() autor: UsuarioAutenticado,
  ): Promise<VersaoPublica[]> {
    return this.roteiro.historico(autor);
  }

  @Get('historico/:numero')
  versao(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('numero', ParseIntPipe) numero: number,
  ): Promise<{ numero: number; roteiro: RoteiroDoBot }> {
    return this.roteiro.versao(autor, numero);
  }

  @Put()
  salvar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Body() dto: SalvarRoteiroDto,
  ): Promise<RoteiroPublico> {
    return this.roteiro.salvar(autor, dto.roteiro, dto.base ?? null);
  }

  @Post('historico/:numero/restaurar')
  @HttpCode(200)
  restaurar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('numero', ParseIntPipe) numero: number,
    @Body() dto: BaseDaEdicaoDto,
  ): Promise<RoteiroPublico> {
    return this.roteiro.restaurar(autor, numero, dto.base ?? null);
  }
}
