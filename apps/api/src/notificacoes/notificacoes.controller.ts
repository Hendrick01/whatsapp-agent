import { Controller, Get } from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import { NotificacoesService, ResumoDeAvisos } from './notificacoes.service';

/**
 * Contadores das notificacoes (ETP13). Dentista fica de fora, como no resto do
 * atendimento: ele nao entra na fila nem responde no WhatsApp.
 */
@Controller('notificacoes')
@Roles(PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR, PapelUsuario.ATENDENTE)
export class NotificacoesController {
  constructor(private readonly notificacoes: NotificacoesService) {}

  @Get('resumo')
  resumo(@UsuarioAtual() autor: UsuarioAutenticado): Promise<ResumoDeAvisos> {
    return this.notificacoes.resumo(autor);
  }
}
