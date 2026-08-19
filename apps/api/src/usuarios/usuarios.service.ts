import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { paraUsuarioPublico } from '../auth/auth.service';
import { UsuarioAutenticado, UsuarioPublico } from '../auth/auth.types';
import { DoisFatoresService } from '../auth/dois-fatores.service';
import { gerarHashSenha } from '../auth/senha';
import { PrismaService } from '../prisma/prisma.service';
import { AtualizarUsuarioDto, CriarUsuarioDto } from './usuarios.dto';

/**
 * Toda consulta e escopada pelo `clinicaId` do token — nunca por um id vindo do
 * corpo da requisicao. E o que impede um admin de uma clinica de enxergar ou
 * alterar usuarios de outra quando o produto virar SaaS.
 */
@Injectable()
export class UsuariosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly doisFatores: DoisFatoresService,
  ) {}

  /** Atalho para nao repetir a flag de 2FA em cada mapeamento. */
  private publico(usuario: Parameters<typeof paraUsuarioPublico>[0]) {
    return paraUsuarioPublico(usuario, this.doisFatores.exigidoParaGestao);
  }

  async listar(autor: UsuarioAutenticado): Promise<UsuarioPublico[]> {
    const usuarios = await this.prisma.usuario.findMany({
      where: { clinicaId: autor.clinicaId },
      orderBy: [{ ativo: 'desc' }, { nome: 'asc' }],
    });

    return usuarios.map((usuario) => this.publico(usuario));
  }

  async criar(
    autor: UsuarioAutenticado,
    dto: CriarUsuarioDto,
  ): Promise<UsuarioPublico> {
    try {
      const usuario = await this.prisma.usuario.create({
        data: {
          clinicaId: autor.clinicaId,
          nome: dto.nome.trim(),
          email: dto.email.toLowerCase().trim(),
          senhaHash: await gerarHashSenha(dto.senha),
          papel: dto.papel,
        },
      });

      return this.publico(usuario);
    } catch (erro) {
      if (
        erro instanceof Prisma.PrismaClientKnownRequestError &&
        erro.code === 'P2002'
      ) {
        throw new ConflictException('Ja existe um usuario com esse e-mail');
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

    const usuario = await this.prisma.usuario.update({
      where: { id: alvo.id },
      data: {
        ...(dto.nome ? { nome: dto.nome.trim() } : {}),
        ...(dto.papel ? { papel: dto.papel } : {}),
        ...(dto.ativo === undefined ? {} : { ativo: dto.ativo }),
      },
    });

    // Desativar deve encerrar as sessoes abertas do usuario.
    if (dto.ativo === false) {
      await this.prisma.refreshToken.updateMany({
        where: { usuarioId: alvo.id, revogadoEm: null },
        data: { revogadoEm: new Date() },
      });
    }

    return this.publico(usuario);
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
