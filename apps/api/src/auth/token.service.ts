import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { JwtConfig } from '../config/configuration';
import { JwtPayload, UsuarioAutenticado } from './auth.types';

/**
 * Emissao e verificacao do access token. Fica isolado do AuthService para que o
 * gateway Socket.io possa validar o handshake sem arrastar o fluxo de login.
 */
@Injectable()
export class TokenService {
  private readonly jwtConfig: JwtConfig;

  constructor(
    private readonly jwt: JwtService,
    config: ConfigService,
  ) {
    this.jwtConfig = config.getOrThrow<JwtConfig>('jwt');
  }

  emitirAccessToken(payload: JwtPayload): Promise<string> {
    return this.jwt.signAsync(payload, {
      secret: this.jwtConfig.secret,
      expiresIn: this.jwtConfig.accessExpiresInMinutes * 60,
    });
  }

  /** Lanca UnauthorizedException quando o token e invalido ou expirou. */
  async verificarAccessToken(token: string): Promise<UsuarioAutenticado> {
    try {
      const payload = await this.jwt.verifyAsync<JwtPayload>(token, {
        secret: this.jwtConfig.secret,
      });

      return {
        id: payload.sub,
        clinicaId: payload.clinicaId,
        papel: payload.papel,
        email: payload.email,
      };
    } catch {
      throw new UnauthorizedException('Token invalido ou expirado');
    }
  }
}
