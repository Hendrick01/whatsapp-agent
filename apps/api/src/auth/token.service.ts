import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { JwtConfig } from '../config/configuration';
import { JwtPayload, UsuarioAutenticado } from './auth.types';

/** Marca do token intermediario do 2FA, para ele nunca valer como access token. */
const TIPO_DESAFIO_2FA = 'desafio-2fa';

/** Cinco minutos: tempo de abrir o app autenticador, nao de sair para o almoco. */
export const DESAFIO_2FA_EXPIRA_EM_SEGUNDOS = 300;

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

  /**
   * Token curto que representa "a senha ja conferiu, falta o segundo fator"
   * (ETP15). Existe para nao guardar a senha nem abrir sessao entre as duas
   * etapas do login. O `tipo` no payload impede que ele seja aceito como access
   * token — e vice-versa.
   */
  emitirDesafioDeSegundoFator(usuarioId: string): Promise<string> {
    return this.jwt.signAsync(
      { sub: usuarioId, tipo: TIPO_DESAFIO_2FA },
      {
        secret: this.jwtConfig.secret,
        expiresIn: DESAFIO_2FA_EXPIRA_EM_SEGUNDOS,
      },
    );
  }

  /** Devolve o id do usuario do desafio, ou lanca se ele nao servir. */
  async verificarDesafioDeSegundoFator(desafio: string): Promise<string> {
    try {
      const payload = await this.jwt.verifyAsync<{
        sub: string;
        tipo?: string;
      }>(desafio, { secret: this.jwtConfig.secret });

      if (payload.tipo !== TIPO_DESAFIO_2FA) {
        throw new UnauthorizedException('Desafio invalido');
      }

      return payload.sub;
    } catch {
      throw new UnauthorizedException('Desafio invalido ou expirado');
    }
  }

  /** Lanca UnauthorizedException quando o token e invalido ou expirou. */
  async verificarAccessToken(token: string): Promise<UsuarioAutenticado> {
    try {
      const payload = await this.jwt.verifyAsync<JwtPayload & { tipo?: string }>(
        token,
        { secret: this.jwtConfig.secret },
      );

      if (payload.tipo === TIPO_DESAFIO_2FA) {
        throw new UnauthorizedException('Token invalido ou expirado');
      }

      return {
        id: payload.sub,
        clinicaId: payload.clinicaId,
        papel: payload.papel,
        email: payload.email,
        manutencao: payload.manutencao,
        precisa2fa: payload.precisa2fa,
        deveTrocarSenha: payload.deveTrocarSenha,
      };
    } catch {
      throw new UnauthorizedException('Token invalido ou expirado');
    }
  }
}
