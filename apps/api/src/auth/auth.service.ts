import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Usuario } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { AuditoriaService } from '../auditoria/auditoria.service';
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
  BloqueioDeLoginException,
  OrigemDaTentativa,
  TentativasDeLoginService,
} from './tentativas.service';
import {
  DESAFIO_2FA_EXPIRA_EM_SEGUNDOS,
  TokenService,
} from './token.service';

const CREDENCIAIS_INVALIDAS = 'E-mail ou senha invalidos';

/**
 * Como as duas etapas do login aparecem na trilha da ETP15. Ficam aqui, e nao
 * no interceptor de auditoria, porque as rotas de login sao publicas: sem
 * usuario resolvido pelo guard, o interceptor nao tem o que registrar — e o
 * acesso ao painel e justamente o evento que uma trilha existe para mostrar.
 */
const ACAO_LOGIN = 'POST /api/auth/login';
const ACAO_LOGIN_2FA = 'POST /api/auth/login/2fa';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly jwtConfig: JwtConfig;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly doisFatores: DoisFatoresService,
    private readonly tentativas: TentativasDeLoginService,
    private readonly auditoria: AuditoriaService,
    config: ConfigService,
  ) {
    this.jwtConfig = config.getOrThrow<JwtConfig>('jwt');
  }

  /**
   * Primeira etapa do login. Quem tem 2FA ativo (ETP15) nao recebe sessao aqui:
   * recebe um desafio de 5 minutos e precisa apresentar o codigo em
   * `concluirSegundoFator`.
   */
  async login(
    email: string,
    senha: string,
    origem: OrigemDaTentativa = {},
  ): Promise<ResultadoDeLogin> {
    const usuario = await this.prisma.usuario.findUnique({
      where: { email: email.toLowerCase().trim() },
      include: { clinica: { select: { ativa: true } } },
    });

    if (!usuario) {
      // Gasta o mesmo tempo de um login real para nao vazar quais e-mails existem.
      await consumirTempoDeHash();
      // A tentativa conta mesmo sem conta correspondente: se so o e-mail
      // cadastrado somasse, o bloqueio diria quem trabalha na clinica.
      await this.contarFalha({ email, ...origem });
      throw new UnauthorizedException(CREDENCIAIS_INVALIDAS);
    }

    const senhaConfere = await conferirSenha(senha, usuario.senhaHash);
    if (!senhaConfere || !usuario.ativo || !usuario.clinica.ativa) {
      await this.registrarFalhaDeAcesso(usuario, ACAO_LOGIN, {
        email,
        ...origem,
      });
      throw new UnauthorizedException(CREDENCIAIS_INVALIDAS);
    }

    await this.garantirAcessoDeManutencaoValido(usuario.id);

    if (this.doisFatores.ativo(usuario)) {
      // Senha certa ainda nao e sessao: o contador so zera quando a segunda
      // etapa passar, senao acertar a senha limparia o rastro do ataque.
      return {
        desafio: await this.tokens.emitirDesafioDeSegundoFator(usuario.id),
        expiraEmSegundos: DESAFIO_2FA_EXPIRA_EM_SEGUNDOS,
      } satisfies DesafioDeSegundoFator;
    }

    await this.prisma.usuario.update({
      where: { id: usuario.id },
      data: { ultimoLoginEm: new Date() },
    });

    await this.tentativas.registrarSucesso({ email });
    await this.registrarSessaoNaTrilha(usuario, ACAO_LOGIN, origem);

    return this.abrirSessao(usuario);
  }

  /** Segunda etapa do login: codigo do app autenticador ou de recuperacao. */
  async concluirSegundoFator(
    desafio: string,
    codigo: string,
    origem: OrigemDaTentativa = {},
  ): Promise<Sessao> {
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
      // O desafio tem contador proprio: seis digitos com cinco minutos de vida
      // cairiam por tentativa e erro se o unico limite fosse o relogio.
      await this.registrarFalhaDeAcesso(usuario, ACAO_LOGIN_2FA, {
        email: usuario.email,
        desafio,
        ...origem,
      });
      throw new UnauthorizedException('Codigo invalido');
    }

    await this.garantirAcessoDeManutencaoValido(usuarioId);

    await this.prisma.usuario.update({
      where: { id: usuarioId },
      data: { ultimoLoginEm: new Date() },
    });

    await this.tentativas.registrarSucesso({
      email: usuario.email,
      desafio,
    });
    await this.registrarSessaoNaTrilha(usuario, ACAO_LOGIN_2FA, origem);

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

  /**
   * Trocar a senha derruba todas as sessoes do usuario e abre uma nova para
   * quem trocou (Lote 17).
   *
   * A sessao nova nao e conforto: o access token de quem entrou com senha
   * temporaria carrega a restricao ate vencer, e o refresh dele acabou de ser
   * revogado. Sem outro no lugar, o painel abriria com tudo em 403.
   */
  async alterarSenha(
    usuarioId: string,
    senhaAtual: string,
    novaSenha: string,
  ): Promise<Sessao> {
    const usuario = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: usuarioId },
      include: { clinica: { select: { ativa: true } } },
    });

    // O access token vale ate vencer, mesmo com a conta ja desativada. Como a
    // troca devolve uma sessao, sem as conferencias do login ela viraria um
    // jeito de prorrogar um acesso encerrado.
    if (!usuario.ativo || !usuario.clinica.ativa) {
      throw new UnauthorizedException('Usuario inativo');
    }

    await this.garantirAcessoDeManutencaoValido(usuarioId);

    if (!(await conferirSenha(senhaAtual, usuario.senhaHash))) {
      throw new UnauthorizedException('Senha atual incorreta');
    }

    const atualizado = await this.prisma.usuario.update({
      where: { id: usuarioId },
      // Trocar a senha resolve a pendencia de senha temporaria (Fase 14.5): a
      // partir daqui so o proprio usuario conhece a senha.
      data: {
        senhaHash: await gerarHashSenha(novaSenha),
        deveTrocarSenha: false,
      },
    });

    // Nesta ordem: a sessao nova precisa nascer depois da revogacao.
    await this.revogarSessoesDoUsuario(usuarioId);

    return this.abrirSessao(atualizado);
  }

  /**
   * Soma a falha aos contadores, registra na trilha e — quando foi esta
   * tentativa que estourou o limite — ja responde 429 em vez de 401.
   *
   * Responder 401 aqui e so bloquear a proxima faria a pessoa descobrir o
   * bloqueio na tentativa seguinte, sem nunca ver o prazo de espera.
   *
   * O 429 na trilha tambem separa "errou a senha" de "foi barrado" — e a
   * segunda linha que mostra um ataque em vez de um esquecimento.
   */
  private async registrarFalhaDeAcesso(
    usuario: Usuario,
    acao: string,
    falha: OrigemDaTentativa & { email?: string; desafio?: string },
  ): Promise<void> {
    const bloqueadoPorSegundos = await this.tentativas.registrarFalha(falha);

    await this.auditoria.registrar({
      clinicaId: usuario.clinicaId,
      usuarioId: usuario.id,
      usuarioEmail: usuario.email,
      usuarioPapel: usuario.papel,
      acao,
      recurso: 'sessao',
      statusHttp: bloqueadoPorSegundos > 0 ? 429 : 401,
      ...(bloqueadoPorSegundos > 0 ? { detalhes: { bloqueadoPorSegundos } } : {}),
      ip: falha.ip ?? null,
      userAgent: falha.userAgent ?? null,
    });

    if (bloqueadoPorSegundos > 0) {
      throw new BloqueioDeLoginException(bloqueadoPorSegundos);
    }
  }

  /**
   * Mesmo desfecho para e-mail que existe e e-mail que nao existe. Se so a
   * conta real respondesse 429 na tentativa que bloqueia, a diferenca de
   * status viraria o oraculo de existencia que o resto do login evita.
   */
  private async contarFalha(
    falha: OrigemDaTentativa & { email?: string; desafio?: string },
  ): Promise<void> {
    const bloqueadoPorSegundos = await this.tentativas.registrarFalha(falha);

    if (bloqueadoPorSegundos > 0) {
      throw new BloqueioDeLoginException(bloqueadoPorSegundos);
    }
  }

  private async registrarSessaoNaTrilha(
    usuario: Usuario,
    acao: string,
    origem: OrigemDaTentativa,
  ): Promise<void> {
    await this.auditoria.registrar({
      clinicaId: usuario.clinicaId,
      usuarioId: usuario.id,
      usuarioEmail: usuario.email,
      usuarioPapel: usuario.papel,
      acao,
      recurso: 'sessao',
      statusHttp: 200,
      ip: origem.ip ?? null,
      userAgent: origem.userAgent ?? null,
    });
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

  /**
   * Encerra todas as sessoes do usuario, apagando os tokens em vez de marca-los
   * (Lote 17). `revogadoEm` fica para a rotacao, onde um token que volta indica
   * vazamento. Aqui quem volta e so outro aparelho com a sessao antiga: marcado,
   * ele acionaria o alarme em `renovar` e derrubaria a sessao nova da pessoa.
   */
  private async revogarSessoesDoUsuario(usuarioId: string): Promise<void> {
    await this.prisma.refreshToken.deleteMany({ where: { usuarioId } });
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
    unidadeIds: usuario.unidadeIds,
    operador: usuario.operador,
  };
}
