import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { paraUsuarioPublico } from '../auth/auth.service';
import { UsuarioAutenticado, UsuarioPublico } from '../auth/auth.types';
import { DoisFatoresService } from '../auth/dois-fatores.service';
import { gerarHashSenha } from '../auth/senha';
import { TentativasDeLoginService } from '../auth/tentativas.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { UnidadesService } from '../unidades/unidades.service';
import { AtualizarUsuarioDto, CriarUsuarioDto } from './usuarios.dto';

/**
 * Usuario como a tela da equipe precisa ver: com o bloqueio de login (Fase
 * 14.5), que nao mora no banco e sim no contador do Redis. Fica fora do
 * `UsuarioPublico` de proposito — na resposta do login o campo seria sempre
 * falso, e um campo que so vale em um lugar confunde nos outros.
 */
export interface UsuarioDaEquipe extends UsuarioPublico {
  /** Segundos restantes do bloqueio por tentativas de login; 0 quando livre. */
  bloqueadoPorSegundos: number;
}

/** 12 caracteres aleatorios: vale ate a pessoa trocar, no proximo acesso. */
const gerarSenhaTemporaria = (): string =>
  randomBytes(9).toString('base64url');

/**
 * Toda consulta e escopada pelo `clinicaId` do token — nunca por um id vindo do
 * corpo da requisicao. E o que impede um admin de uma clinica de enxergar ou
 * alterar usuarios de outra quando o produto virar SaaS.
 */
@Injectable()
export class UsuariosService {
  private readonly logger = new Logger(UsuariosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly doisFatores: DoisFatoresService,
    private readonly tentativas: TentativasDeLoginService,
    private readonly unidades: UnidadesService,
    private readonly realtime: RealtimeGateway,
  ) {}

  /** Atalho para nao repetir a flag de 2FA em cada mapeamento. */
  private publico(usuario: Parameters<typeof paraUsuarioPublico>[0]) {
    return paraUsuarioPublico(usuario, this.doisFatores.exigidoParaGestao);
  }

  async listar(autor: UsuarioAutenticado): Promise<UsuarioDaEquipe[]> {
    const usuarios = await this.prisma.usuario.findMany({
      where: { clinicaId: autor.clinicaId },
      orderBy: [{ ativo: 'desc' }, { nome: 'asc' }],
    });

    // Sem isso o bloqueio seria invisivel para quem pode desfaze-lo: o
    // atendente diria "nao entra" e a gestao nao teria como distinguir senha
    // errada de conta barrada.
    const bloqueios = await this.tentativas.bloqueiosPorEmail(
      usuarios.map((usuario) => usuario.email),
    );

    return usuarios.map((usuario) => ({
      ...this.publico(usuario),
      bloqueadoPorSegundos: bloqueios.get(usuario.email) ?? 0,
    }));
  }

  /**
   * Cadastra alguem na equipe (Lote 15). A senha segue o desenho do reset:
   * gerada aqui, devolvida uma unica vez e trocada no primeiro acesso, para
   * que uma senha conhecida por quem cadastrou nao valha indefinidamente.
   */
  async criar(
    autor: UsuarioAutenticado,
    dto: CriarUsuarioDto,
  ): Promise<{ usuario: UsuarioPublico; senhaTemporaria: string }> {
    const senhaTemporaria = gerarSenhaTemporaria();
    const unidadeIds = await this.unidades.conferirIds(
      autor.clinicaId,
      dto.unidadeIds ?? [],
    );

    try {
      const usuario = await this.prisma.usuario.create({
        data: {
          clinicaId: autor.clinicaId,
          nome: dto.nome.trim(),
          email: dto.email.toLowerCase().trim(),
          senhaHash: await gerarHashSenha(senhaTemporaria),
          deveTrocarSenha: true,
          papel: dto.papel,
          unidadeIds,
        },
      });

      this.logger.log(
        `${usuario.email} cadastrado como ${usuario.papel} por ${autor.email}`,
      );

      return { usuario: this.publico(usuario), senhaTemporaria };
    } catch (erro) {
      if (
        erro instanceof Prisma.PrismaClientKnownRequestError &&
        erro.code === 'P2002'
      ) {
        throw new ConflictException('Já existe um usuário com esse e-mail');
      }
      throw erro;
    }
  }

  async atualizar(
    autor: UsuarioAutenticado,
    id: string,
    dto: AtualizarUsuarioDto,
  ): Promise<UsuarioPublico> {
    const alvo = await this.buscarNaClinica(autor, id);

    // Sem isso um admin poderia se rebaixar ou se desativar e deixar a clinica
    // sem ninguem capaz de administrar usuarios.
    if (alvo.id === autor.id && (dto.papel || dto.ativo === false)) {
      throw new ForbiddenException(
        'Nao e possivel alterar o proprio papel ou se desativar',
      );
    }

    const unidadeIds =
      dto.unidadeIds === undefined
        ? undefined
        : await this.unidades.conferirIds(autor.clinicaId, dto.unidadeIds);

    const usuario = await this.prisma.usuario.update({
      where: { id: alvo.id },
      data: {
        ...(dto.nome ? { nome: dto.nome.trim() } : {}),
        ...(dto.papel ? { papel: dto.papel } : {}),
        ...(dto.ativo === undefined ? {} : { ativo: dto.ativo }),
        ...(unidadeIds === undefined ? {} : { unidadeIds }),
      },
    });

    // Unidades ou papel mudam o que a pessoa ve (Lote 5): o painel aberto
    // dela troca de sala agora, nao no proximo login.
    if (unidadeIds !== undefined || dto.papel) {
      await this.realtime.atualizarSalasDoUsuario(usuario);
    }

    // Desativar deve encerrar as sessoes abertas do usuario.
    if (dto.ativo === false) {
      await this.prisma.refreshToken.updateMany({
        where: { usuarioId: alvo.id, revogadoEm: null },
        data: { revogadoEm: new Date() },
      });
    }

    return this.publico(usuario);
  }

  /**
   * Reset de senha pelo admin (Fase 14.5).
   *
   * Fecha o buraco de "atendente esqueceu a senha e fica travado ate alguem
   * mexer no banco" — o caso muito mais comum que o do celular perdido, que o
   * 2FA da Fase 14 ja resolvia com os codigos de recuperacao.
   *
   * A senha e **gerada aqui e mostrada uma unica vez**, no mesmo desenho da
   * credencial de manutencao da ETP15: quem reseta entrega por um canal seguro
   * e nao escolhe a senha de ninguem. E o usuario cai em sessao restrita ate
   * troca-la, para que uma senha conhecida pelo administrador nao continue
   * valendo indefinidamente.
   */
  async resetarSenha(
    autor: UsuarioAutenticado,
    id: string,
  ): Promise<{ senhaTemporaria: string }> {
    const alvo = await this.buscarNaClinica(autor, id);

    if (alvo.id === autor.id) {
      // Trocar a propria senha exige a atual (`POST /api/auth/senha`). Permitir
      // o reset em si mesmo daria a um token roubado o poder de trocar a senha
      // sem conhecer a antiga.
      throw new ForbiddenException(
        'Use a troca de senha para alterar a sua propria',
      );
    }

    const senhaTemporaria = gerarSenhaTemporaria();

    await this.prisma.$transaction([
      this.prisma.usuario.update({
        where: { id: alvo.id },
        data: {
          senhaHash: await gerarHashSenha(senhaTemporaria),
          deveTrocarSenha: true,
        },
      }),
      // As sessoes abertas caem: se a senha foi esquecida ou vazou, uma aba
      // ainda logada e exatamente o que nao pode continuar valendo.
      this.prisma.refreshToken.updateMany({
        where: { usuarioId: alvo.id, revogadoEm: null },
        data: { revogadoEm: new Date() },
      }),
    ]);

    this.logger.warn(
      `Senha de ${alvo.email} resetada por ${autor.email}`,
    );

    return { senhaTemporaria };
  }

  /**
   * Libera na hora a conta barrada pelo limite de tentativas (Fase 14.5).
   *
   * E a saida do efeito colateral aceito do bloqueio por e-mail: quem sabe o
   * e-mail de alguem consegue mante-lo bloqueado insistindo de proposito, e
   * esperar o prazo passar com paciente na fila nao e resposta. Nao mexe no
   * bloqueio por IP — esse nao e sobre uma pessoa, e liberar por engano
   * devolveria o orcamento inteiro a quem estava atacando.
   */
  async liberarBloqueio(autor: UsuarioAutenticado, id: string): Promise<void> {
    const alvo = await this.buscarNaClinica(autor, id);

    await this.tentativas.liberarConta(alvo.email);

    this.logger.warn(`Bloqueio de login de ${alvo.email} liberado por ${autor.email}`);
  }

  private async buscarNaClinica(autor: UsuarioAutenticado, id: string) {
    const usuario = await this.prisma.usuario.findFirst({
      where: { id, clinicaId: autor.clinicaId },
    });

    if (!usuario) {
      throw new NotFoundException('Usuario nao encontrado');
    }

    return usuario;
  }
}
