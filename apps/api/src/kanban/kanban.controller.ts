import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
} from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import { MoverCartaoDto, QuadroDto } from './kanban.dto';
import { CartaoDoFunil, ColunaDoFunil, KanbanService } from './kanban.service';

/** Kanban do funil (ETP7). Dentista fica de fora, como no resto do atendimento. */
@Controller('kanban')
@Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR, PapelUsuario.ATENDENTE)
export class KanbanController {
  constructor(private readonly kanban: KanbanService) {}

  @Get()
  quadro(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Query() filtros: QuadroDto,
  ): Promise<ColunaDoFunil[]> {
    return this.kanban.quadro(autor, filtros);
  }

  @Patch(':clienteId')
  mover(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('clienteId', ParseUUIDPipe) clienteId: string,
    @Body() dto: MoverCartaoDto,
  ): Promise<CartaoDoFunil> {
    return this.kanban.mover(autor, clienteId, dto.statusFunil, {
      retomarEm: dto.retomarEm,
      motivoPerda: dto.motivoPerda,
    });
  }
}
