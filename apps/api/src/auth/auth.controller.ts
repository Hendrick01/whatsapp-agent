import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { SemAuditoria } from '../auditoria/auditoria.decorators';
import { JwtConfig } from '../config/configuration';
import { AuthService } from './auth.service';
import {
  AlterarSenhaDto,
  CodigoDoAppDto,
  LoginDto,
  SegundoFatorDto,
  SenhaAtualDto,
} from './auth.dto';
import {
  DesafioDeSegundoFator,
  ehDesafio,
  Sessao,
  UsuarioAutenticado,
  UsuarioPublico,
} from './auth.types';
import {
  gravarCookieDeRefresh,
  lerCookieDeRefresh,
  limparCookieDeRefresh,
} from './cookies';
import {
  ipDaRequisicao,
  LimiteDeTentativasGuard,
  marcarRetryAfter,
} from './limite-tentativas.guard';
import { BloqueioDeLoginException } from './tentativas.service';
import { PermiteSessaoRestrita, Public, UsuarioAtual } from './decorators';
import {
  CadastroDeSegundoFator,
  DoisFatoresService,
} from './dois-fatores.service';

/** Sessao como ela sai na resposta: sem o refresh token, que vai no cookie. */
export type RespostaDeSessao = Omit<Sessao, 'refreshToken'>;

@Controller('auth')
export class AuthController {
  private readonly producao: boolean;
  private readonly jwt: JwtConfig;

  constructor(
    private readonly auth: AuthService,
    private readonly doisFatores: DoisFatoresService,
    config: ConfigService,
  ) {
    this.producao = config.getOrThrow<string>('env') === 'production';
    this.jwt = config.getOrThrow<JwtConfig>('jwt');
  }

  /**
   * A trilha de auditoria desta rota (ETP15) e escrita pelo AuthService, e nao
   * pelo interceptor: rota publica nao tem usuario resolvido por guard nenhum,
   * entao o interceptor passa reto. Ver `ACAO_LOGIN` la.
   */
  @Public()
  @UseGuards(LimiteDeTentativasGuard)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDto,
    @Req() requisicao: Request,
    @Res({ passthrough: true }) resposta: Response,
  ): Promise<RespostaDeSessao | DesafioDeSegundoFator> {
    const resultado = await comRetryAfter(resposta, () =>
      this.auth.login(dto.email, dto.senha, origemDa(requisicao)),
    );

    return ehDesafio(resultado)
      ? resultado
      : this.responderSessao(resultado, resposta);
  }

  /** Segunda etapa do login de quem tem 2FA ativo (ETP15). */
  @Public()
  @UseGuards(LimiteDeTentativasGuard)
  @Post('login/2fa')
  @HttpCode(HttpStatus.OK)
  async concluirLogin(
    @Body() dto: SegundoFatorDto,
    @Req() requisicao: Request,
    @Res({ passthrough: true }) resposta: Response,
  ): Promise<RespostaDeSessao> {
    const sessao = await comRetryAfter(resposta, () =>
      this.auth.concluirSegundoFator(
        dto.desafio,
        dto.codigo,
        origemDa(requisicao),
      ),
    );

    return this.responderSessao(sessao, resposta);
  }

  /**
   * O refresh token vem do cookie httpOnly, nao do corpo: o painel nao tem mais
   * como le-lo, e e justamente esse o ponto da migracao.
   */
  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @SemAuditoria()
  async refresh(
    @Req() requisicao: Request,
    @Res({ passthrough: true }) resposta: Response,
  ): Promise<RespostaDeSessao> {
    const token = lerCookieDeRefresh(requisicao);

    if (!token) {
      throw new UnauthorizedException('Sessao nao encontrada');
    }

    try {
      return this.responderSessao(await this.auth.renovar(token), resposta);
    } catch (erro) {
      // Refresh recusado (expirado, revogado, reutilizado) deixa de existir no
      // navegador: manter o cookie so faria o painel repetir a tentativa.
      limparCookieDeRefresh(resposta, this.producao);
      throw erro;
    }
  }

  /** Publico de proposito: deslogar deve funcionar com o access token expirado. */
  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Req() requisicao: Request,
    @Res({ passthrough: true }) resposta: Response,
  ): Promise<void> {
    const token = lerCookieDeRefresh(requisicao);

    if (token) {
      await this.auth.logout(token);
    }

    limparCookieDeRefresh(resposta, this.producao);
  }

  @Get('me')
  @PermiteSessaoRestrita()
  perfil(@UsuarioAtual() usuario: UsuarioAutenticado): Promise<UsuarioPublico> {
    return this.auth.perfil(usuario.id);
  }

  /**
   * Alcancavel pela sessao restrita: e a saida de quem tem senha temporaria.
   * Responde como um login, com a sessao ja sem a restricao (Lote 17).
   */
  @Post('senha')
  @HttpCode(HttpStatus.OK)
  @PermiteSessaoRestrita()
  async alterarSenha(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Body() dto: AlterarSenhaDto,
    @Res({ passthrough: true }) resposta: Response,
  ): Promise<RespostaDeSessao> {
    return this.responderSessao(
      await this.auth.alterarSenha(usuario.id, dto.senhaAtual, dto.novaSenha),
      resposta,
    );
  }

  // --- Verificacao em duas etapas (ETP15) ----------------------------------

  @Get('2fa')
  @PermiteSessaoRestrita()
  async situacaoDoSegundoFator(
    @UsuarioAtual() usuario: UsuarioAutenticado,
  ): Promise<{
    ativo: boolean;
    obrigatorio: boolean;
    codigosRestantes: number;
  }> {
    const perfil = await this.auth.perfil(usuario.id);

    return {
      ativo: perfil.doisFatoresAtivo,
      obrigatorio: perfil.precisa2fa || perfil.doisFatoresAtivo,
      codigosRestantes: await this.doisFatores.codigosDeRecuperacaoRestantes(
        usuario.id,
      ),
    };
  }

  @Post('2fa/iniciar')
  @HttpCode(HttpStatus.OK)
  @PermiteSessaoRestrita()
  iniciarSegundoFator(
    @UsuarioAtual() usuario: UsuarioAutenticado,
  ): Promise<CadastroDeSegundoFator> {
    return this.doisFatores.iniciarCadastro(usuario.id);
  }

  @Post('2fa/ativar')
  @HttpCode(HttpStatus.OK)
  @PermiteSessaoRestrita()
  async ativarSegundoFator(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Body() dto: CodigoDoAppDto,
  ): Promise<{ codigosDeRecuperacao: string[] }> {
    return {
      codigosDeRecuperacao: await this.doisFatores.ativar(
        usuario.id,
        dto.codigo,
      ),
    };
  }

  @Post('2fa/desativar')
  @HttpCode(HttpStatus.NO_CONTENT)
  desativarSegundoFator(
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Body() dto: SenhaAtualDto,
  ): Promise<void> {
    return this.doisFatores.desativar(usuario.id, dto.senha);
  }

  @Post('2fa/codigos')
  @HttpCode(HttpStatus.OK)
  async renovarCodigosDeRecuperacao(
    @UsuarioAtual() usuario: UsuarioAutenticado,
  ): Promise<{ codigosDeRecuperacao: string[] }> {
    return {
      codigosDeRecuperacao:
        await this.doisFatores.gerarNovosCodigosDeRecuperacao(usuario.id),
    };
  }

  /** Grava o cookie e devolve a sessao sem o refresh token no corpo. */
  private responderSessao(
    sessao: Sessao,
    resposta: Response,
  ): RespostaDeSessao {
    gravarCookieDeRefresh(
      resposta,
      sessao.refreshToken,
      this.producao,
      this.jwt.refreshExpiresInDays,
    );

    const { refreshToken: _descartado, ...publica } = sessao;

    return publica;
  }
}

/**
 * Manda o `Retry-After` quando foi esta tentativa que estourou o limite. O
 * guard cuida das requisicoes que ja chegam bloqueadas; aqui e o caso em que o
 * bloqueio nasce no meio da propria requisicao, depois do guard ter passado.
 */
async function comRetryAfter<T>(
  resposta: Response,
  acao: () => Promise<T>,
): Promise<T> {
  try {
    return await acao();
  } catch (erro) {
    if (erro instanceof BloqueioDeLoginException) {
      marcarRetryAfter(resposta, erro.segundos);
    }

    throw erro;
  }
}

/** Quem esta tentando entrar, para o limite de tentativas e para a trilha. */
const origemDa = (requisicao: Request) => ({
  ip: ipDaRequisicao(requisicao),
  userAgent: requisicao.get('user-agent') ?? null,
});
