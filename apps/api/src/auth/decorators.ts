import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import type { Request } from 'express';
import { UsuarioAutenticado } from './auth.types';

export const PUBLIC_KEY = 'rota:publica';
export const ROLES_KEY = 'rota:papeis';
export const SESSAO_RESTRITA_KEY = 'rota:sessao-restrita';

/** Libera a rota do JwtAuthGuard global. */
export const Public = () => SetMetadata(PUBLIC_KEY, true);

/**
 * Libera a rota para uma **sessao restrita** — aquela que existe so para o
 * usuario resolver a pendencia que a restringe. Sao duas hoje:
 *   - gestor que ainda nao ativou o 2FA obrigatorio (ETP15);
 *   - usuario com senha temporaria definida por um admin (Fase 14.5).
 *
 * Em ambos os casos o token e valido, mas so serve para ver o proprio perfil e
 * resolver a pendencia. Sem esta lista, a exigencia viraria um bloqueio sem
 * saida.
 */
export const PermiteSessaoRestrita = () =>
  SetMetadata(SESSAO_RESTRITA_KEY, true);

/** Restringe a rota aos papeis informados (ETP15). */
export const Roles = (...papeis: PapelUsuario[]) =>
  SetMetadata(ROLES_KEY, papeis);

/** Injeta o usuario autenticado resolvido pelo JwtAuthGuard. */
export const UsuarioAtual = createParamDecorator(
  (_dado: unknown, ctx: ExecutionContext): UsuarioAutenticado => {
    const request = ctx
      .switchToHttp()
      .getRequest<Request & { usuario: UsuarioAutenticado }>();

    return request.usuario;
  },
);
