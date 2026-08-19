import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { UsuarioAutenticado } from './auth.types';
import { PERMITE_2FA_PENDENTE_KEY, PUBLIC_KEY } from './decorators';
import { TokenService } from './token.service';

/**
 * Guard global: toda rota exige um access token valido, exceto as marcadas com
 * @Public(). Errar para o lado fechado evita que uma rota nova nasca aberta por
 * esquecimento.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const publica = this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (publica) return true;

    const request = context
      .switchToHttp()
      .getRequest<Request & { usuario?: UsuarioAutenticado }>();

    const token = extrairBearer(request.headers.authorization);
    if (!token) {
      throw new UnauthorizedException('Token de acesso ausente');
    }

    const usuario = await this.tokens.verificarAccessToken(token);
    request.usuario = usuario;

    // Gestor com 2FA obrigatorio pendente (ETP15) tem token valido, mas ele so
    // serve para cadastrar o segundo fator.
    if (usuario.precisa2fa) {
      const liberada = this.reflector.getAllAndOverride<boolean>(
        PERMITE_2FA_PENDENTE_KEY,
        [context.getHandler(), context.getClass()],
      );

      if (!liberada) {
        throw new ForbiddenException(
          'Ative a verificacao em duas etapas para continuar',
        );
      }
    }

    return true;
  }
}

function extrairBearer(header?: string): string | undefined {
  const [tipo, valor] = header?.split(' ') ?? [];
  return tipo === 'Bearer' && valor ? valor : undefined;
}
