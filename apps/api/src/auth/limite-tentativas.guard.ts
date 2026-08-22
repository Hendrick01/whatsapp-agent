import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  BloqueioDeLoginException,
  TentativasDeLoginService,
} from './tentativas.service';

/**
 * Porta de entrada do limite de tentativas (Fase 14.5, item 5): recusa a
 * requisicao antes de qualquer conferencia de senha ou de codigo.
 *
 * E um guard, e nao uma checagem dentro do AuthService, por dois motivos: aqui
 * a recusa acontece antes de gastar um hash de bcrypt (que e caro de proposito
 * e seria o alvo obvio de quem quer derrubar a API), e so o guard alcanca a
 * resposta para mandar o `Retry-After` que diz ao cliente quando voltar.
 *
 * Quem soma as falhas e o AuthService, que e quem sabe se a tentativa deu certo.
 */
@Injectable()
export class LimiteDeTentativasGuard implements CanActivate {
  constructor(private readonly tentativas: TentativasDeLoginService) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const http = contexto.switchToHttp();
    const requisicao = http.getRequest<Request>();
    // O guard roda antes do ValidationPipe: o corpo ainda e o que o cliente
    // mandou, entao nada aqui pode supor que veio string.
    const corpo = (requisicao.body ?? {}) as Record<string, unknown>;

    const segundos = await this.tentativas.segundosBloqueado({
      email: texto(corpo.email),
      desafio: texto(corpo.desafio),
      ip: ipDaRequisicao(requisicao),
    });

    if (segundos <= 0) {
      return true;
    }

    marcarRetryAfter(http.getResponse<Response>(), segundos);

    throw new BloqueioDeLoginException(segundos);
  }
}

/** Diz ao cliente quando voltar, em vez de deixa-lo tentar de novo no escuro. */
export function marcarRetryAfter(resposta: Response, segundos: number): void {
  resposta.setHeader('Retry-After', String(segundos));
}

const texto = (valor: unknown): string | null =>
  typeof valor === 'string' && valor.trim() !== '' ? valor : null;

/**
 * IP de quem chamou. Atras de proxy so vale com `TRUST_PROXY` configurado — ver
 * o aviso do bootstrap: sem isso o Express devolve o IP do proprio proxy e o
 * contador por IP passaria a somar a clinica inteira num balde so.
 */
export const ipDaRequisicao = (requisicao: Request): string | null =>
  requisicao.ip ?? null;
