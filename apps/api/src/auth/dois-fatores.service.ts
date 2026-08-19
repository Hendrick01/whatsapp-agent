import {
  BadRequestException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PapelUsuario, Usuario } from '@prisma/client';
import { createHash } from 'node:crypto';
import { toDataURL } from 'qrcode';
import { LgpdConfig } from '../config/configuration';
import { CriptoService } from '../cripto/cripto.service';
import { PrismaService } from '../prisma/prisma.service';
import { conferirSenha } from './senha';
import {
  conferirTotp,
  gerarCodigosDeRecuperacao,
  gerarSegredoTotp,
  normalizarCodigoDeRecuperacao,
  uriOtpauth,
} from './totp';

/** Papeis para os quais a ETP15 pede 2FA. */
export const PAPEIS_COM_2FA_OBRIGATORIO: PapelUsuario[] = [
  PapelUsuario.ADMIN,
  PapelUsuario.SUPERVISOR,
];

/**
 * Versao pura da regra, para quem so tem o registro do usuario em maos (a
 * listagem de `usuarios`, por exemplo) e nao quer arrastar o servico inteiro.
 */
export function precisaAtivarDoisFatores(
  usuario: Pick<Usuario, 'papel' | 'totpAtivadoEm'>,
  exigidoParaGestao: boolean,
): boolean {
  return (
    exigidoParaGestao &&
    PAPEIS_COM_2FA_OBRIGATORIO.includes(usuario.papel) &&
    usuario.totpAtivadoEm === null
  );
}

export interface CadastroDeSegundoFator {
  segredo: string;
  uri: string;
  /** PNG em data URI, pronto para um `<img>` no painel. */
  qrCode: string;
}

/**
 * Segundo fator dos perfis de gestao (ETP15).
 *
 * Por que TOTP e nao codigo por WhatsApp ou e-mail: o codigo por WhatsApp custa
 * uma mensagem paga por login e falha justamente quando a integracao com a Meta
 * esta fora do ar (que e quando o admin mais precisa entrar); o e-mail exigiria
 * um servico de envio que o projeto ainda nao tem, e que dependeria da
 * hospedagem que a ETP16 ainda nao escolheu.
 *
 * O segredo e guardado cifrado (`CriptoService`). Nao passa pela extension do
 * Prisma porque `usuarios` nao e acessado pelo cliente escopado por clinica —
 * decisao herdada da Fase 3.
 */
@Injectable()
export class DoisFatoresService {
  private readonly logger = new Logger(DoisFatoresService.name);
  private readonly lgpd: LgpdConfig;

  constructor(
    private readonly prisma: PrismaService,
    private readonly cripto: CriptoService,
    config: ConfigService,
  ) {
    this.lgpd = config.getOrThrow<LgpdConfig>('lgpd');
  }

  get exigidoParaGestao(): boolean {
    return this.lgpd.exigir2faGestao;
  }

  /** Usuario que ainda nao pode usar o sistema por falta do segundo fator. */
  precisaAtivar(usuario: Pick<Usuario, 'papel' | 'totpAtivadoEm'>): boolean {
    return precisaAtivarDoisFatores(usuario, this.exigidoParaGestao);
  }

  ativo(usuario: Pick<Usuario, 'totpAtivadoEm'>): boolean {
    return usuario.totpAtivadoEm !== null;
  }

  /**
   * Passo 1: gera o segredo e devolve o QR. O segredo ja e gravado, mas o 2FA so
   * passa a valer no `ativar` — gravar antes e o que permite confirmar o codigo
   * sem carregar segredo em sessao, e um segredo sem `totpAtivadoEm` nao protege
   * nem atrapalha nada.
   */
  async iniciarCadastro(usuarioId: string): Promise<CadastroDeSegundoFator> {
    const usuario = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: usuarioId },
      include: { clinica: { select: { nome: true } } },
    });

    if (usuario.totpAtivadoEm) {
      throw new BadRequestException(
        'O segundo fator ja esta ativo. Desative antes de cadastrar outro aparelho.',
      );
    }

    const segredo = gerarSegredoTotp();

    await this.prisma.usuario.update({
      where: { id: usuarioId },
      data: { totpSegredo: this.cripto.cifrar(segredo) },
    });

    const uri = uriOtpauth(usuario.clinica.nome, usuario.email, segredo);

    return { segredo, uri, qrCode: await toDataURL(uri) };
  }

  /**
   * Passo 2: confirma que o app foi cadastrado de verdade. So aqui o 2FA passa a
   * valer — ativar sem conferir um codigo trancaria a conta de quem escaneou o
   * QR errado.
   */
  async ativar(usuarioId: string, codigo: string): Promise<string[]> {
    const usuario = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: usuarioId },
    });

    if (usuario.totpAtivadoEm) {
      throw new BadRequestException('O segundo fator ja esta ativo');
    }

    if (!usuario.totpSegredo) {
      throw new BadRequestException(
        'Nenhum segundo fator em cadastro. Comece pelo QR code.',
      );
    }

    if (!conferirTotp(this.cripto.decifrar(usuario.totpSegredo), codigo)) {
      throw new UnauthorizedException('Codigo invalido');
    }

    const codigos = await this.regravarCodigosDeRecuperacao(usuarioId);

    await this.prisma.usuario.update({
      where: { id: usuarioId },
      data: { totpAtivadoEm: new Date() },
    });

    this.logger.log(`Segundo fator ativado para o usuario ${usuarioId}`);

    return codigos;
  }

  /** Exige a senha: sem isso, um token roubado desligaria a propria protecao. */
  async desativar(usuarioId: string, senha: string): Promise<void> {
    const usuario = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: usuarioId },
    });

    if (!(await conferirSenha(senha, usuario.senhaHash))) {
      throw new UnauthorizedException('Senha incorreta');
    }

    await this.prisma.$transaction([
      this.prisma.codigoRecuperacao.deleteMany({ where: { usuarioId } }),
      this.prisma.usuario.update({
        where: { id: usuarioId },
        data: { totpSegredo: null, totpAtivadoEm: null },
      }),
    ]);

    this.logger.warn(`Segundo fator desativado para o usuario ${usuarioId}`);
  }

  /**
   * Confere o codigo do login. Aceita tanto o TOTP quanto um codigo de
   * recuperacao, que e consumido no uso.
   */
  async conferir(usuarioId: string, codigo: string): Promise<boolean> {
    const usuario = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: usuarioId },
    });

    if (!usuario.totpAtivadoEm || !usuario.totpSegredo) {
      return false;
    }

    if (conferirTotp(this.cripto.decifrar(usuario.totpSegredo), codigo)) {
      return true;
    }

    return this.consumirCodigoDeRecuperacao(usuarioId, codigo);
  }

  async gerarNovosCodigosDeRecuperacao(usuarioId: string): Promise<string[]> {
    const usuario = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: usuarioId },
    });

    if (!usuario.totpAtivadoEm) {
      throw new BadRequestException('Ative o segundo fator antes');
    }

    return this.regravarCodigosDeRecuperacao(usuarioId);
  }

  async codigosDeRecuperacaoRestantes(usuarioId: string): Promise<number> {
    return this.prisma.codigoRecuperacao.count({
      where: { usuarioId, usadoEm: null },
    });
  }

  private async consumirCodigoDeRecuperacao(
    usuarioId: string,
    codigo: string,
  ): Promise<boolean> {
    const hash = hashDoCodigo(codigo);

    // `updateMany` com `usadoEm: null` no filtro e o que torna o consumo atomico:
    // duas tentativas simultaneas com o mesmo codigo, so uma marca a linha.
    const { count } = await this.prisma.codigoRecuperacao.updateMany({
      where: { usuarioId, codigoHash: hash, usadoEm: null },
      data: { usadoEm: new Date() },
    });

    if (count > 0) {
      this.logger.warn(
        `Usuario ${usuarioId} entrou com codigo de recuperacao (${await this.codigosDeRecuperacaoRestantes(
          usuarioId,
        )} restantes)`,
      );
    }

    return count > 0;
  }

  /** Gerar novos codigos invalida os antigos: e o que faz "de uso unico" valer. */
  private async regravarCodigosDeRecuperacao(
    usuarioId: string,
  ): Promise<string[]> {
    const codigos = gerarCodigosDeRecuperacao();

    await this.prisma.$transaction([
      this.prisma.codigoRecuperacao.deleteMany({ where: { usuarioId } }),
      this.prisma.codigoRecuperacao.createMany({
        data: codigos.map((codigo) => ({
          usuarioId,
          codigoHash: hashDoCodigo(codigo),
        })),
      }),
    ]);

    return codigos;
  }
}

/**
 * SHA-256 e nao bcrypt: o codigo tem 40 bits de entropia aleatoria, entao nao ha
 * o que um hash lento proteja aqui, e o login com codigo de recuperacao nao
 * pode ficar caro a ponto de virar alvo de negacao de servico.
 */
export function hashDoCodigo(codigo: string): string {
  return createHash('sha256')
    .update(normalizarCodigoDeRecuperacao(codigo))
    .digest('hex');
}
