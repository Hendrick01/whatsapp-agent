import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import { LiberarConversaDto, PresencaDto, TransferirConversaDto } from './fila.dto';
import { ConversaEmAtendimento, FilaService, ItemDaFila } from './fila.service';

/**
 * Fila multiatendente (ETP8/ETP9).
 *
 * Dentista fica de fora de todas as rotas: ele aparece nos agendamentos e nas
 * metricas, mas nao atende no WhatsApp.
 */
@Controller('fila')
@Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR, PapelUsuario.ATENDENTE)
export class FilaController {
  constructor(private readonly fila: FilaService) {}

  /** Conversas aguardando atendimento, mais antiga primeiro. */
  @Get()
  listar(@UsuarioAtual() autor: UsuarioAutenticado): Promise<ItemDaFila[]> {
    return this.fila.listar(autor);
  }

  /** O que esta na minha mao agora, com o tempo restante do prazo de 15 min. */
  @Get('minhas')
  minhas(
    @UsuarioAtual() autor: UsuarioAutenticado,
  ): Promise<ConversaEmAtendimento[]> {
    return this.fila.minhas(autor);
  }

  @Put('presenca')
  presenca(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Body() dto: PresencaDto,
  ): Promise<{ online: boolean; sugestoesRedistribuidas: number }> {
    return this.fila.definirPresenca(autor, dto.online);
  }

  @Post(':conversaId/assumir')
  assumir(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('conversaId', ParseUUIDPipe) conversaId: string,
  ): Promise<ConversaEmAtendimento> {
    return this.fila.assumir(autor, conversaId);
  }

  @Post(':conversaId/liberar')
  liberar(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('conversaId', ParseUUIDPipe) conversaId: string,
    @Body() dto: LiberarConversaDto,
  ): Promise<ItemDaFila> {
    return this.fila.liberar(autor, conversaId, dto.motivo);
  }

  /** Reatribuicao manual: decisao de supervisao (ETP8). */
  @Post(':conversaId/transferir')
  @Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR)
  transferir(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Param('conversaId', ParseUUIDPipe) conversaId: string,
    @Body() dto: TransferirConversaDto,
  ): Promise<ConversaEmAtendimento> {
    return this.fila.transferir(autor, conversaId, dto.paraUsuarioId);
  }

  /**
   * Roda a varredura de auto-liberacao na hora. O job periodico faz isso sozinho
   * a cada minuto; o endpoint existe para operacao e para o teste ponta a ponta
   * nao depender de esperar o relogio.
   */
  @Post('manutencao')
  @Roles(PapelUsuario.ADMIN)
  manutencao(): Promise<{ liberadas: number }> {
    return this.fila.liberarInativas().then((liberadas) => ({ liberadas }));
  }
}
