import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Usuario } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { JwtConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import {
  DesafioDeSegundoFator,
  ResultadoDeLogin,
  Sessao,
  UsuarioPublico,
} from './auth.types';
import {
  DoisFatoresService,
  precisaAtivarDoisFatores,
} from './dois-fatores.service';
import { conferirSenha, consumirTempoDeHash, gerarHashSenha } from './senha';
import {
  DESAFIO_2FA_EXPIRA_EM_SEGUNDOS,
  TokenService,
} from './token.service';

const CREDENCIAIS_INVALIDAS = 'E-mail ou senha invalidos';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly jwtConfig: JwtConfig;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly doisFatores: DoisFatoresService,
    config: ConfigService,
  ) {
    this.jwtConfig = config.getOrThrow<JwtConfig>('jwt');
  }

  /**
   * Primeira etapa do login. Quem tem 2FA ativo (ETP15) nao recebe sessao aqui:
   * recebe um desafio de 5 minutos e precisa apresentar o codigo em
   * `concluirSegundoFator`.
   */
  async login(email: string, senha: string): Promise<ResultadoDeLogin> {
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

    await this.garantirAcessoDeManutencaoValido(usuario.id);

    if (this.doisFatores.ativo(usuario)) {
      return {
        desafio: await this.tokens.emitirDesafioDeSegundoFator(usuario.id),
        expiraEmSegundos: DESAFIO_2FA_EXPIRA_EM_SEGUNDOS,
      } satisfies DesafioDeSegundoFator;
    }

    await this.prisma.usuario.update({
      where: { id: usuario.id },
      data: { ultimoLoginEm: new Date() },
    });

    return this.abrirSessao(usuario);
  }

  /** Segunda etapa do login: codigo do app autenticador ou de recuperacao. */
  async concluirSegundoFator(desafio: string, codigo: string): Promise<Sessao> {
    const usuarioId = await this.tokens.verificarDesafioDeSegundoFator(desafio);

    const usuario = await this.prisma.usuario.findUnique({
      where: { id: usuarioId },
      include: { clinica: { select: { ativa: true } } },
    });

    if (!usuario || !usuario.ativo || !usuario.clinica.ativa) {
      throw new UnauthorizedException(CREDENCIAIS_INVALIDAS);
    }

    if (!(await this.doisFatores.conferir(usuarioId, codigo))) {
      this.logger.warn(`Codigo de segundo fator invalido (usuario ${usuarioId})`);
      throw new UnauthorizedException('Codigo invalido');
    }

    await this.garantirAcessoDeManutencaoValido(usuarioId);

    await this.prisma.usuario.update({
      where: { id: usuarioId },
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

    // Concessao de manutencao expirada nao renova: e o que faz a expiracao
    // automatica da ETP15 valer tambem para quem ja estava com a sessao aberta.
    await this.garantirAcessoDeManutencaoValido(usuario.id);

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

    return this.paraUsuarioPublico(usuario);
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
      // Trocar a senha resolve a pendencia de senha temporaria (Fase 14.5): a
      // partir daqui so o proprio usuario conhece a senha.
      data: {
        senhaHash: await gerarHashSenha(novaSenha),
        deveTrocarSenha: false,
      },
    });

    await this.revogarSessoesDoUsuario(usuarioId);
  }

  private async abrirSessao(usuario: Usuario): Promise<Sessao> {
    const manutencao = await this.ehAcessoDeManutencao(usuario.id);
    // Conta de manutencao nao passa pela exigencia de 2FA — ver o porque no
    // cabecalho do ManutencaoService.
    const precisa2fa = !manutencao && this.doisFatores.precisaAtivar(usuario);

    const accessToken = await this.tokens.emitirAccessToken({
      sub: usuario.id,
      clinicaId: usuario.clinicaId,
      papel: usuario.papel,
      email: usuario.email,
      ...(manutencao ? { manutencao: true } : {}),
      ...(precisa2fa ? { precisa2fa: true } : {}),
      ...(usuario.deveTrocarSenha ? { deveTrocarSenha: true } : {}),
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

    return {
      accessToken,
      refreshToken,
      usuario: this.paraUsuarioPublico(usuario),
    };
  }

  /** Concessao de manutencao vencida derruba o acesso na hora (ETP15). */
  private async garantirAcessoDeManutencaoValido(
    usuarioId: string,
  ): Promise<void> {
    const acesso = await this.prisma.acessoManutencao.findUnique({
      where: { usuarioId },
    });

    if (!acesso) {
      return;
    }

    if (acesso.encerradoEm || acesso.expiraEm <= new Date()) {
      throw new UnauthorizedException('Acesso de manutencao expirado');
    }
  }

  private async ehAcessoDeManutencao(usuarioId: string): Promise<boolean> {
    const total = await this.prisma.acessoManutencao.count({
      where: { usuarioId },
    });

    return total > 0;
  }

  private paraUsuarioPublico(usuario: Usuario): UsuarioPublico {
    return paraUsuarioPublico(usuario, this.doisFatores.exigidoParaGestao);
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

export function paraUsuarioPublico(
  usuario: Usuario,
  exigir2faGestao: boolean,
): UsuarioPublico {
  return {
    id: usuario.id,
    nome: usuario.nome,
    email: usuario.email,
    papel: usuario.papel,
    ativo: usuario.ativo,
    clinicaId: usuario.clinicaId,
    doisFatoresAtivo: usuario.totpAtivadoEm !== null,
    precisa2fa: precisaAtivarDoisFatores(usuario, exigir2faGestao),
    deveTrocarSenha: usuario.deveTrocarSenha,
  };
}
