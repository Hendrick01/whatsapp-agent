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

/** Libera a rota do JwtAuthGuard global. */
export const Public = () => SetMetadata(PUBLIC_KEY, true);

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
