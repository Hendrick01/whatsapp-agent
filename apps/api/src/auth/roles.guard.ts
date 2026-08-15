import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PapelUsuario } from '@prisma/client';
import type { Request } from 'express';
import { UsuarioAutenticado } from './auth.types';
import { ROLES_KEY } from './decorators';

/**
 * Aplica o @Roles(). Roda depois do JwtAuthGuard, entao o usuario ja esta
 * resolvido na requisicao. Rota sem @Roles fica liberada para qualquer papel
 * autenticado.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const papeis = this.reflector.getAllAndOverride<PapelUsuario[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!papeis?.length) return true;

    const { usuario } = context
      .switchToHttp()
      .getRequest<Request & { usuario?: UsuarioAutenticado }>();

    if (!usuario || !papeis.includes(usuario.papel)) {
      throw new ForbiddenException(
        `Acao restrita aos papeis: ${papeis.join(', ')}`,
      );
    }

    return true;
  }
}
