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
import { FilaService, PAPEIS_DE_ATENDIMENTO } from '../fila/fila.service';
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

/** O que a edicao devolve (Lote 16). */
export interface UsuarioAtualizado extends UsuarioPublico {
  /** Conversas que voltaram para a fila porque a pessoa deixou de atender. */
  conversasDevolvidas: number;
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
    private readonly fila: FilaService,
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
      throw traduzirEmailRepetido(erro);
    }
  }

  /**
   * Edita alguem da equipe. Quem deixa de atender (desativado, ou numa funcao
   * que nao ve as conversas) sai do painel na hora e devolve o que tinha em
   * maos (Lote 16). O historico fica: a conta e desativada, nunca apagada.
   */
  async atualizar(
    autor: UsuarioAutenticado,
    id: string,
    dto: AtualizarUsuarioDto,
  ): Promise<UsuarioAtualizado> {
    const alvo = await this.buscarNaClinica(autor, id);

    // Sem isso um admin poderia se rebaixar ou se desativar e deixar a clinica
    // sem ninguem capaz de administrar usuarios. O e-mail entra pela mesma
    // razao do reset: com um token roubado, trocar o proprio login sem saber a
    // senha trancaria o dono da conta para fora.
    if (
      alvo.id === autor.id &&
      (dto.papel || dto.ativo === false || dto.email !== undefined)
    ) {
      throw new ForbiddenException(
        'Só outro administrador muda o seu e-mail, a sua função ou desativa você',
      );
    }

    const unidadeIds =
      dto.unidadeIds === undefined
        ? undefined
        : await this.unidades.conferirIds(autor.clinicaId, dto.unidadeIds);

    const usuario = await this.prisma.usuario
      .update({
        where: { id: alvo.id },
        data: {
          ...(dto.nome ? { nome: dto.nome.trim() } : {}),
          ...(dto.email ? { email: dto.email.toLowerCase().trim() } : {}),
          ...(dto.papel ? { papel: dto.papel } : {}),
          ...(dto.ativo === undefined ? {} : { ativo: dto.ativo }),
          ...(unidadeIds === undefined ? {} : { unidadeIds }),
        },
      })
      .catch((erro: unknown) => {
        throw traduzirEmailRepetido(erro);
      });

    const desativado = dto.ativo === false;
    const mudouDeFuncao = usuario.papel !== alvo.papel;

    // Desativar deve encerrar as sessoes abertas do usuario. Antes de derrubar
    // as conexoes: o painel dela tenta renovar assim que cai. Apaga em vez de
    // marcar pelo mesmo motivo do reset: a conta pode ser reativada.
    if (desativado) {
      await this.prisma.refreshToken.deleteMany({
        where: { usuarioId: alvo.id },
      });
    }

    if (desativado || mudouDeFuncao) {
      // A funcao vai no token: reconectar troca o token e as salas de uma vez.
      this.realtime.encerrarConexoes(
        alvo.id,
        desativado ? 'conta desativada' : 'função alterada',
      );
    } else if (unidadeIds !== undefined) {
      // Unidades mudam o que a pessoa ve (Lote 5): o painel aberto dela troca
      // de sala agora, nao no proximo login.
      await this.realtime.atualizarSalasDoUsuario(usuario);
    }

    const deixouDeAtender =
      desativado ||
      (mudouDeFuncao && !PAPEIS_DE_ATENDIMENTO.includes(usuario.papel));

    if (desativado || mudouDeFuncao || usuario.email !== alvo.email) {
      this.logger.warn(
        `Conta ${usuario.email} alterada por ${autor.email}: papel ${usuario.papel}, ${usuario.ativo ? 'ativa' : 'desativada'}`,
      );
    }

    return {
      ...this.publico(usuario),
      conversasDevolvidas: deixouDeAtender
        ? await this.devolverConversas(usuario, desativado)
        : 0,
    };
  }

  /**
   * Falha aqui nao desfaz a mudanca de acesso, que ja valeu e e o mais
   * importante: o que sobrar volta sozinho na auto-liberacao de 15 minutos.
   */
  private async devolverConversas(
    usuario: { id: string; clinicaId: string; nome: string },
    desativado: boolean,
  ): Promise<number> {
    try {
      return await this.fila.devolverTudoDe(
        usuario,
        desativado
          ? `o acesso de ${usuario.nome} foi desativado`
          : `${usuario.nome} mudou de função e não atende mais as conversas`,
      );
    } catch (erro) {
      this.logger.error(
        `Conversas de ${usuario.id} nao voltaram para a fila: ${
          erro instanceof Error ? erro.message : String(erro)
        }`,
      );
      return 0;
    }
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
      // ainda logada e exatamente o que nao pode continuar valendo. Apagadas, e
      // nao marcadas: a aba antiga, ao tentar renovar, passaria por token
      // vazado e derrubaria quem acabou de entrar com a senha nova (Lote 17).
      this.prisma.refreshToken.deleteMany({ where: { usuarioId: alvo.id } }),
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

/** O e-mail e unico na instalacao inteira: o login nao pergunta a empresa. */
function traduzirEmailRepetido(erro: unknown): unknown {
  return erro instanceof Prisma.PrismaClientKnownRequestError &&
    erro.code === 'P2002'
    ? new ConflictException('Já existe um usuário com esse e-mail')
    : erro;
}
