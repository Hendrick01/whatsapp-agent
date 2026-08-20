import { Body, Controller, Get, Patch } from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import { AtualizarClinicaDto } from './clinica.dto';
import { ClinicaService, ConfiguracaoDaClinica } from './clinica.service';

/**
 * Configuracao da clinica (Fase 14.5). Horario e fuso sao operacao e cabem a
 * supervisao; os ids da Meta sao integracao e o servico exige ADMIN para eles.
 */
@Controller('clinica')
@Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
export class ClinicaController {
  constructor(private readonly clinica: ClinicaService) {}

  @Get()
  configuracao(
    @UsuarioAtual() autor: UsuarioAutenticado,
  ): Promise<ConfiguracaoDaClinica> {
    return this.clinica.configuracao(autor.clinicaId);
  }

  @Patch()
  atualizar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Body() dto: AtualizarClinicaDto,
  ): Promise<ConfiguracaoDaClinica> {
    return this.clinica.atualizar(autor, dto);
  }
}
