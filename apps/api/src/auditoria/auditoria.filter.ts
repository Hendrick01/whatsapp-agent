import { ArgumentsHost, Catch, HttpException, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Request, Response } from 'express';
import {
  bancoForaDoAr,
  ESPERA_SUGERIDA_S,
  respostaDeBancoFora,
} from '../prisma/banco-fora';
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
 *
 * Como e o filtro global, e tambem aqui que o Postgres fora do ar vira 503
 * com `Retry-After` (Lote 4, ver `prisma/banco-fora.ts`). Esse caso nao vai
 * para a trilha: ela mora no mesmo banco que acabou de cair.
 */
@Catch()
export class AuditoriaExceptionFilter extends BaseExceptionFilter {
  private readonly logger = new Logger(AuditoriaExceptionFilter.name);

  /** Uma linha de log por queda, nao uma por pedido. */
  private avisouQuedaEm = 0;

  constructor(private readonly auditoria: AuditoriaService) {
    super();
  }

  catch(excecao: unknown, host: ArgumentsHost): void {
    if (bancoForaDoAr(excecao)) {
      this.avisarQueda(excecao);

      if (host.getType() === 'http') {
        host
          .switchToHttp()
          .getResponse<Response>()
          .setHeader('Retry-After', String(ESPERA_SUGERIDA_S));
      }

      super.catch(respostaDeBancoFora(), host);
      return;
    }

    if (host.getType() === 'http') {
      this.registrar(excecao, host);
    }

    super.catch(excecao, host);
  }

  private avisarQueda(excecao: unknown): void {
    const agora = Date.now();

    if (agora - this.avisouQuedaEm < ESPERA_SUGERIDA_S * 1000) return;

    this.avisouQuedaEm = agora;
    const motivo =
      excecao instanceof Error
        ? excecao.message.split('\n')[0]
        : String(excecao);
    this.logger.warn(`Postgres indisponivel, respondendo 503: ${motivo}`);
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
      statusHttp: excecao instanceof HttpException ? excecao.getStatus() : 500,
      manutencao: usuario.manutencao === true,
      detalhes: detalhesDaRequisicao(requisicao),
      ip: requisicao.ip ?? null,
      userAgent: requisicao.get('user-agent') ?? null,
    });
  }
}
