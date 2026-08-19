import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PapelUsuario } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { UsuarioAutenticado } from '../auth/auth.types';
import { gerarHashSenha } from '../auth/senha';
import { LgpdConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';

export interface ConcessaoDeManutencao {
  id: string;
  email: string;
  /** Mostrada uma unica vez, no retorno da criacao. */
  senha: string;
  expiraEm: Date;
}

/**
 * Acesso de manutencao/suporte da ETP15.
 *
 * A etapa recusa explicitamente o acesso permanente. O que existe aqui e uma
 * concessao: alguem com papel ADMIN cria, com **motivo escrito** e prazo, e o
 * sistema devolve uma credencial descartavel. Passado o prazo, a varredura da
 * `LgpdService` desativa o usuario e revoga as sessoes — ninguem precisa lembrar
 * de fechar.
 *
 * Duas decisoes que valem registro:
 *   - **A concessao cria um usuario proprio**, em vez de emprestar a conta de
 *     alguem. E o que faz a trilha de auditoria distinguir "a clinica fez" de
 *     "o suporte fez"; toda requisicao dessa sessao entra na trilha, leitura
 *     inclusive (`manutencao: true`).
 *   - **A conta de manutencao nao exige 2FA**, mesmo tendo papel ADMIN. Ela ja e
 *     limitada no tempo, auditada por inteiro e a senha e entregue uma unica vez;
 *     obrigar o cadastro de um app autenticador numa conta de quatro horas so
 *     empurraria o suporte de volta para o velho "me passa a senha do admin".
 */
@Injectable()
export class ManutencaoService {
  private readonly logger = new Logger(ManutencaoService.name);
  private readonly config: LgpdConfig;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    config: ConfigService,
  ) {
    this.config = config.getOrThrow<LgpdConfig>('lgpd');
  }

  get maximoDeHoras(): number {
    return this.config.manutencaoMaxHoras;
  }

  async conceder(
    autor: UsuarioAutenticado,
    dados: { motivo: string; horas: number },
  ): Promise<ConcessaoDeManutencao> {
    if (dados.horas > this.maximoDeHoras) {
      throw new BadRequestException(
        `O acesso de manutencao pode durar no maximo ${this.maximoDeHoras} horas`,
      );
    }

    const sufixo = randomBytes(4).toString('hex');
    const email = `manutencao-${sufixo}@suporte.local`;
    const senha = randomBytes(12).toString('base64url');
    const expiraEm = new Date(Date.now() + dados.horas * 60 * 60 * 1000);

    const acesso = await this.prisma.$transaction(async (tx) => {
      const usuario = await tx.usuario.create({
        data: {
          clinicaId: autor.clinicaId,
          nome: `Suporte tecnico (${sufixo})`,
          email,
          senhaHash: await gerarHashSenha(senha),
          papel: PapelUsuario.ADMIN,
        },
      });

      return tx.acessoManutencao.create({
        data: {
          clinicaId: autor.clinicaId,
          usuarioId: usuario.id,
          motivo: dados.motivo.trim(),
          expiraEm,
          concedidoPorId: autor.id,
          concedidoPorEmail: autor.email,
        },
      });
    });

    await this.auditoria.registrar({
      clinicaId: autor.clinicaId,
      usuarioId: autor.id,
      usuarioEmail: autor.email,
      usuarioPapel: autor.papel,
      acao: 'Acesso de manutencao concedido',
      recurso: 'acesso-manutencao',
      recursoId: acesso.id,
      statusHttp: 201,
      detalhes: { motivo: acesso.motivo, horas: dados.horas },
    });

    this.logger.warn(
      `Acesso de manutencao ${acesso.id} concedido por ${autor.email} ate ${expiraEm.toISOString()}`,
    );

    return { id: acesso.id, email, senha, expiraEm };
  }

  /** Encerra antes do prazo. Fechar cedo sempre pode; estender, nunca. */
  async encerrar(autor: UsuarioAutenticado, id: string): Promise<void> {
    const acesso = await this.prisma
      .paraClinica(autor.clinicaId)
      .acessoManutencao.findUnique({ where: { id } });

    if (!acesso) {
      throw new NotFoundException('Acesso de manutencao nao encontrado');
    }

    if (acesso.encerradoEm) {
      return;
    }

    const agora = new Date();

    await this.prisma.$transaction([
      this.prisma.acessoManutencao.update({
        where: { id },
        data: { encerradoEm: agora },
      }),
      this.prisma.usuario.update({
        where: { id: acesso.usuarioId },
        data: { ativo: false },
      }),
      this.prisma.refreshToken.updateMany({
        where: { usuarioId: acesso.usuarioId, revogadoEm: null },
        data: { revogadoEm: agora },
      }),
    ]);

    await this.auditoria.registrar({
      clinicaId: autor.clinicaId,
      usuarioId: autor.id,
      usuarioEmail: autor.email,
      usuarioPapel: autor.papel,
      acao: 'Acesso de manutencao encerrado',
      recurso: 'acesso-manutencao',
      recursoId: id,
      statusHttp: 200,
    });
  }

  /**
   * Lista as concessoes com o que cada uma fez. A contagem de requisicoes vem da
   * trilha: uma concessao aberta e nunca usada e informacao tao util quanto uma
   * com trezentas chamadas.
   */
  async listar(clinicaId: string) {
    const prisma = this.prisma.paraClinica(clinicaId);
    const acessos = await prisma.acessoManutencao.findMany({
      orderBy: { criadoEm: 'desc' },
      take: 50,
      include: { usuario: { select: { email: true, ativo: true } } },
    });

    const agora = new Date();

    return Promise.all(
      acessos.map(async (acesso) => ({
        id: acesso.id,
        motivo: acesso.motivo,
        email: acesso.usuario.email,
        concedidoPor: acesso.concedidoPorEmail,
        criadoEm: acesso.criadoEm,
        expiraEm: acesso.expiraEm,
        encerradoEm: acesso.encerradoEm,
        ativo: !acesso.encerradoEm && acesso.expiraEm > agora,
        requisicoes: await prisma.logAuditoria.count({
          where: { usuarioId: acesso.usuarioId },
        }),
      })),
    );
  }
}
