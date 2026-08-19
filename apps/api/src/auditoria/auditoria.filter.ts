import { ArgumentsHost, Catch, HttpException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Request } from 'express';
import { UsuarioAutenticado } from '../auth/auth.types';
import {
  detalhesDaRequisicao,
  recursoDaRota,
  rotaDaRequisicao,
} from './auditoria.interceptor';
import { AuditoriaService } from './auditoria.service';

/**
 * Registra na trilha (ETP15) toda requisicao autenticada que terminou em erro.
 *
 * Existe porque o interceptor nao alcanca o caso mais interessante: **um guard
 * que recusa**. No NestJS os guards rodam antes dos interceptors, entao um 403
 * do `RolesGuard` — atendente tentando abrir a auditoria, dentista tentando ver
 * o dashboard — nunca chegaria ao interceptor, e e exatamente esse acesso
 * negado que uma trilha existe para mostrar.
 *
 * Divisao com o interceptor, para nao haver registro em dobro: interceptor
 * grava so o sucesso, o filtro grava so a falha.
 *
 * Ao contrario do interceptor, o filtro nao filtra por metodo: falha e rara e
 * cada uma diz alguma coisa, entao GET negado tambem entra. Requisicao sem
 * usuario (rota publica, token invalido) fica de fora — nao ha quem registrar.
 */
@Catch()
export class AuditoriaExceptionFilter extends BaseExceptionFilter {
  constructor(private readonly auditoria: AuditoriaService) {
    super();
  }

  catch(excecao: unknown, host: ArgumentsHost): void {
    if (host.getType() === 'http') {
      this.registrar(excecao, host);
    }

    super.catch(excecao, host);
  }

  private registrar(excecao: unknown, host: ArgumentsHost): void {
    const requisicao = host
      .switchToHttp()
      .getRequest<Request & { usuario?: UsuarioAutenticado }>();
    const usuario = requisicao.usuario;

    if (!usuario) {
      return;
    }

    void this.auditoria.registrar({
      clinicaId: usuario.clinicaId,
      usuarioId: usuario.id,
      usuarioEmail: usuario.email,
      usuarioPapel: usuario.papel,
      acao: `${requisicao.method} ${rotaDaRequisicao(requisicao)}`,
      recurso: recursoDaRota(requisicao),
      recursoId: null,
      statusHttp:
        excecao instanceof HttpException ? excecao.getStatus() : 500,
      manutencao: usuario.manutencao === true,
      detalhes: detalhesDaRequisicao(requisicao),
      ip: requisicao.ip ?? null,
      userAgent: requisicao.get('user-agent') ?? null,
    });
  }
}
