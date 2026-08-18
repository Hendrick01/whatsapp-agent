import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import {
  AtualizarDentistaDto,
  CriarAgendamentoDto,
  CriarDentistaDto,
  ListarAgendaDto,
  ListarDentistasDto,
  ReagendarDto,
  RegistrarStatusDto,
} from './agenda.dto';
import { AgendamentoDoPainel, AgendamentosService } from './agendamentos.service';
import { DentistaPublico, DentistasService } from './dentistas.service';

/**
 * Agenda da clinica (ETP1): marcacao de consulta, comparecimento e
 * reagendamento.
 *
 * O papel DENTISTA le a agenda — e a tela que interessa a ele — mas nao marca
 * nem registra comparecimento; isso e trabalho da recepcao.
 */
@Controller('agendamentos')
@Roles(
  PapelUsuario.ADMIN,
  PapelUsuario.SUPERVISOR,
  PapelUsuario.ATENDENTE,
  PapelUsuario.DENTISTA,
)
export class AgendamentosController {
  constructor(private readonly agendamentos: AgendamentosService) {}

  @Get()
  listar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Query() filtros: ListarAgendaDto,
  ): Promise<AgendamentoDoPainel[]> {
    return this.agendamentos.listar(autor, {
      de: filtros.de ? new Date(filtros.de) : undefined,
      ate: filtros.ate ? new Date(filtros.ate) : undefined,
      dentistaId: filtros.dentistaId,
      clienteId: filtros.clienteId,
      status: filtros.status,
    });
  }

  @Post()
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR, PapelUsuario.ATENDENTE)
  criar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Body() dto: CriarAgendamentoDto,
  ): Promise<AgendamentoDoPainel> {
    return this.agendamentos.criar(autor, {
      clienteId: dto.clienteId,
      inicioEm: new Date(dto.inicioEm),
      dentistaId: dto.dentistaId,
      conversaId: dto.conversaId,
      duracaoMinutos: dto.duracaoMinutos,
      procedimento: dto.procedimento,
      observacao: dto.observacao,
      valor: dto.valor,
    });
  }

  @Patch(':id')
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR, PapelUsuario.ATENDENTE)
  reagendar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReagendarDto,
  ): Promise<AgendamentoDoPainel> {
    return this.agendamentos.reagendar(autor, id, {
      inicioEm: dto.inicioEm ? new Date(dto.inicioEm) : undefined,
      duracaoMinutos: dto.duracaoMinutos,
      dentistaId: dto.dentistaId,
      procedimento: dto.procedimento,
      observacao: dto.observacao,
      valor: dto.valor,
    });
  }

  /** "Paciente compareceu?" da ETP1 — e o que reposiciona o cliente no kanban. */
  @Post(':id/status')
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR, PapelUsuario.ATENDENTE)
  registrarStatus(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RegistrarStatusDto,
  ): Promise<AgendamentoDoPainel> {
    return this.agendamentos.registrarStatus(autor, id, dto.status);
  }
}

@Controller('dentistas')
@Roles(
  PapelUsuario.ADMIN,
  PapelUsuario.SUPERVISOR,
  PapelUsuario.ATENDENTE,
  PapelUsuario.DENTISTA,
)
export class DentistasController {
  constructor(private readonly dentistas: DentistasService) {}

  @Get()
  listar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Query() filtros: ListarDentistasDto,
  ): Promise<DentistaPublico[]> {
    return this.dentistas.listar(autor, filtros.incluirInativos === 'true');
  }

  @Post()
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
  criar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Body() dto: CriarDentistaDto,
  ): Promise<DentistaPublico> {
    return this.dentistas.criar(autor, dto);
  }

  @Patch(':id')
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
  atualizar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AtualizarDentistaDto,
  ): Promise<DentistaPublico> {
    return this.dentistas.atualizar(autor, id, dto);
  }
}
