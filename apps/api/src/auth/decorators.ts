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
export const PERMITE_2FA_PENDENTE_KEY = 'rota:2fa-pendente';

/** Libera a rota do JwtAuthGuard global. */
export const Public = () => SetMetadata(PUBLIC_KEY, true);

/**
 * Libera a rota para o gestor que ainda nao ativou o 2FA obrigatorio (ETP15).
 * So o necessario para ele conseguir ativar: ver o proprio perfil e cadastrar o
 * segundo fator. Sem isso o 2FA obrigatorio seria um bloqueio sem saida.
 */
export const Permite2faPendente = () =>
  SetMetadata(PERMITE_2FA_PENDENTE_KEY, true);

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
