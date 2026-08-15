import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Usuario } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { JwtConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import { Sessao, UsuarioPublico } from './auth.types';
import { conferirSenha, consumirTempoDeHash, gerarHashSenha } from './senha';
import { TokenService } from './token.service';

const CREDENCIAIS_INVALIDAS = 'E-mail ou senha invalidos';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly jwtConfig: JwtConfig;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    config: ConfigService,
  ) {
    this.jwtConfig = config.getOrThrow<JwtConfig>('jwt');
  }

  async login(email: string, senha: string): Promise<Sessao> {
    const usuario = await this.prisma.usuario.findUnique({
      where: { email: email.toLowerCase().trim() },
      include: { clinica: { select: { ativa: true } } },
    });

    if (!usuario) {
      // Gasta o mesmo tempo de um login real para nao vazar quais e-mails existem.
      await consumirTempoDeHash();
      throw new UnauthorizedException(CREDENCIAIS_INVALIDAS);
    }

    const senhaConfere = await conferirSenha(senha, usuario.senhaHash);
    if (!senhaConfere || !usuario.ativo || !usuario.clinica.ativa) {
      throw new UnauthorizedException(CREDENCIAIS_INVALIDAS);
    }

    await this.prisma.usuario.update({
      where: { id: usuario.id },
      data: { ultimoLoginEm: new Date() },
    });

    return this.abrirSessao(usuario);
  }

  /**
   * Rotaciona o refresh token. Se um token ja revogado for apresentado, tratamos
   * como indicio de vazamento e derrubamos todas as sessoes do usuario.
   */
  async renovar(refreshToken: string): Promise<Sessao> {
    const registro = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(refreshToken) },
      include: {
        usuario: { include: { clinica: { select: { ativa: true } } } },
      },
    });

    if (!registro) {
      throw new UnauthorizedException('Refresh token invalido');
    }

    if (registro.revogadoEm) {
      this.logger.warn(
        `Refresh token reutilizado (usuario ${registro.usuarioId}); todas as sessoes foram revogadas`,
      );
      await this.revogarSessoesDoUsuario(registro.usuarioId);
      throw new UnauthorizedException('Refresh token invalido');
    }

    if (registro.expiraEm <= new Date()) {
      throw new UnauthorizedException('Refresh token expirado');
    }

    const { usuario } = registro;
    if (!usuario.ativo || !usuario.clinica.ativa) {
      throw new UnauthorizedException('Usuario inativo');
    }

    await this.prisma.refreshToken.update({
      where: { id: registro.id },
      data: { revogadoEm: new Date() },
    });

    return this.abrirSessao(usuario);
  }

  async logout(refreshToken: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: hashToken(refreshToken), revogadoEm: null },
      data: { revogadoEm: new Date() },
    });
  }

  async perfil(usuarioId: string): Promise<UsuarioPublico> {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: usuarioId },
    });

    if (!usuario || !usuario.ativo) {
      throw new UnauthorizedException('Usuario nao encontrado ou inativo');
    }

    return paraUsuarioPublico(usuario);
  }

  /** Trocar a senha derruba as demais sessoes do usuario. */
  async alterarSenha(
    usuarioId: string,
    senhaAtual: string,
    novaSenha: string,
  ): Promise<void> {
    const usuario = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: usuarioId },
    });

    if (!(await conferirSenha(senhaAtual, usuario.senhaHash))) {
      throw new UnauthorizedException('Senha atual incorreta');
    }

    await this.prisma.usuario.update({
      where: { id: usuarioId },
      data: { senhaHash: await gerarHashSenha(novaSenha) },
    });

    await this.revogarSessoesDoUsuario(usuarioId);
  }

  private async abrirSessao(usuario: Usuario): Promise<Sessao> {
    const accessToken = await this.tokens.emitirAccessToken({
      sub: usuario.id,
      clinicaId: usuario.clinicaId,
      papel: usuario.papel,
      email: usuario.email,
    });

    const refreshToken = randomBytes(48).toString('hex');
    const expiraEm = new Date();
    expiraEm.setDate(expiraEm.getDate() + this.jwtConfig.refreshExpiresInDays);

    await this.prisma.refreshToken.create({
      data: {
        usuarioId: usuario.id,
        tokenHash: hashToken(refreshToken),
        expiraEm,
      },
    });

    return { accessToken, refreshToken, usuario: paraUsuarioPublico(usuario) };
  }

  private async revogarSessoesDoUsuario(usuarioId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { usuarioId, revogadoEm: null },
      data: { revogadoEm: new Date() },
    });
  }
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function paraUsuarioPublico(usuario: Usuario): UsuarioPublico {
  return {
    id: usuario.id,
    nome: usuario.nome,
    email: usuario.email,
    papel: usuario.papel,
    ativo: usuario.ativo,
    clinicaId: usuario.clinicaId,
  };
}
