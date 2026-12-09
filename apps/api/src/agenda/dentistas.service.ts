import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';

export interface DentistaPublico {
  id: string;
  nome: string;
  especialidade: string | null;
  ativo: boolean;
  usuarioId: string | null;
}

/**
 * Cadastro de dentistas (ETP4/ETP12).
 *
 * Existe separado de `usuarios` porque a maioria dos dentistas nao usa o painel:
 * eles aparecem na agenda e nas metricas de conversao, e quem precisa de login
 * ganha um usuario com papel DENTISTA ligado ao registro.
 */
@Injectable()
export class DentistasService {
  constructor(private readonly prisma: PrismaService) {}

  async listar(
    autor: UsuarioAutenticado,
    incluirInativos = false,
  ): Promise<DentistaPublico[]> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);

    const dentistas = await prisma.dentista.findMany({
      where: incluirInativos ? {} : { ativo: true },
      orderBy: [{ ativo: 'desc' }, { nome: 'asc' }],
    });

    return dentistas.map(paraPublico);
  }

  async criar(
    autor: UsuarioAutenticado,
    dados: { nome: string; especialidade?: string; usuarioId?: string },
  ): Promise<DentistaPublico> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);

    try {
      const dentista = await prisma.dentista.create({
        data: {
          clinicaId: autor.clinicaId,
          nome: dados.nome.trim(),
          especialidade: dados.especialidade?.trim() || null,
          usuarioId: dados.usuarioId,
        },
      });

      return paraPublico(dentista);
    } catch (erro) {
      if (
        erro instanceof Prisma.PrismaClientKnownRequestError &&
        erro.code === 'P2002'
      ) {
        throw new ConflictException(
          'Este usuario ja esta ligado a outro profissional',
        );
      }

      throw erro;
    }
  }

  async atualizar(
    autor: UsuarioAutenticado,
    id: string,
    dados: { nome?: string; especialidade?: string; ativo?: boolean },
  ): Promise<DentistaPublico> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const existente = await prisma.dentista.findUnique({ where: { id } });

    if (!existente) {
      throw new NotFoundException('Profissional nao encontrado');
    }

    const dentista = await prisma.dentista.update({
      where: { id },
      data: {
        ...(dados.nome ? { nome: dados.nome.trim() } : {}),
        ...(dados.especialidade !== undefined
          ? { especialidade: dados.especialidade.trim() || null }
          : {}),
        ...(dados.ativo === undefined ? {} : { ativo: dados.ativo }),
      },
    });

    return paraPublico(dentista);
  }
}

function paraPublico(dentista: {
  id: string;
  nome: string;
  especialidade: string | null;
  ativo: boolean;
  usuarioId: string | null;
}): DentistaPublico {
  return {
    id: dentista.id,
    nome: dentista.nome,
    especialidade: dentista.especialidade,
    ativo: dentista.ativo,
    usuarioId: dentista.usuarioId,
  };
}
