import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import { CampanhaPublica, CampanhasService } from './campanhas.service';
import { InvestimentoDto, PainelDeMetricasDto } from './metricas.dto';
import { Metricas, MetricasService } from './metricas.service';

/** Periodo padrao quando o painel nao manda datas: os ultimos 30 dias. */
export const DIAS_PADRAO = 30;

export function periodoPadrao(agora = new Date()): { de: Date; ate: Date } {
  return {
    de: new Date(agora.getTime() - DIAS_PADRAO * 24 * 60 * 60 * 1000),
    ate: agora,
  };
}

/**
 * Dashboard da ETP12.
 *
 * So supervisao le: o painel junta receita, investimento e desempenho por
 * pessoa, que e informacao de gestao e nao de operacao. Dentista tambem fica de
 * fora — ele ve a propria agenda, nao o faturamento da clinica.
 */
@Controller()
@Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
export class MetricasController {
  constructor(
    private readonly metricas: MetricasService,
    private readonly campanhas: CampanhasService,
  ) {}

  @Get('metricas')
  painel(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Query() filtros: PainelDeMetricasDto,
  ): Promise<Metricas> {
    const padrao = periodoPadrao();

    return this.metricas.painel(autor, {
      de: filtros.de ? new Date(filtros.de) : padrao.de,
      ate: filtros.ate ? new Date(filtros.ate) : padrao.ate,
    });
  }

  @Get('campanhas')
  listarCampanhas(
    @UsuarioAtual() autor: UsuarioAutenticado,
  ): Promise<CampanhaPublica[]> {
    return this.campanhas.listar(autor);
  }

  @Patch('campanhas/:id')
  definirInvestimento(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: InvestimentoDto,
  ): Promise<CampanhaPublica> {
    return this.campanhas.definirInvestimento(autor, id, dto.investimento);
  }
}
