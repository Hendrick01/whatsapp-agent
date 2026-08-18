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
  AtualizarClienteDto,
  ListarConversasDto,
  ListarMensagensDto,
  ResponderDto,
} from './conversas.dto';
import {
  ConversasService,
  DetalheDaConversa,
  MensagemDoPainel,
  ResumoDeConversa,
} from './conversas.service';

/**
 * Painel de conversas (ETP6). As tres colunas do layout batem com as tres
 * leituras: lista, historico e dados do cliente.
 */
@Controller('conversas')
@Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR, PapelUsuario.ATENDENTE)
export class ConversasController {
  constructor(private readonly conversas: ConversasService) {}

  @Get()
  listar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Query() filtros: ListarConversasDto,
  ): Promise<ResumoDeConversa[]> {
    return this.conversas.listar(autor, {
      apenasMinhas: filtros.apenasMinhas === 'true',
      incluirEncerradas: filtros.incluirEncerradas === 'true',
      busca: filtros.busca,
    });
  }

  @Get(':id')
  detalhar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DetalheDaConversa> {
    return this.conversas.detalhar(autor, id);
  }

  @Get(':id/mensagens')
  mensagens(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() filtros: ListarMensagensDto,
  ): Promise<MensagemDoPainel[]> {
    return this.conversas.mensagens(autor, id, {
      antesDe: filtros.antesDe ? new Date(filtros.antesDe) : undefined,
      limite: filtros.limite,
    });
  }

  @Post(':id/mensagens')
  responder(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResponderDto,
  ): Promise<{ mensagemId: string; waMessageId: string }> {
    return this.conversas.responder(autor, id, dto.texto);
  }

  @Post(':id/lida')
  marcarComoLida(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ naoLidas: number }> {
    return this.conversas.marcarComoLida(autor, id);
  }

  @Patch(':id/cliente')
  atualizarCliente(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AtualizarClienteDto,
  ): Promise<DetalheDaConversa> {
    return this.conversas.atualizarCliente(autor, id, dto);
  }
}
