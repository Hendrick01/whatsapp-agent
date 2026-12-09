import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import {
  DadosDoEnsinamento,
  ENSINAMENTOS_ATIVOS,
  ENSINAMENTOS_POR_EMPRESA,
  problemaNoEnsinamento,
} from './ensinamento';

export interface EnsinamentoPublico {
  id: string;
  texto: string;
  ativo: boolean;
  atualizadoEm: Date;
}

const CAMPOS = {
  id: true,
  texto: true,
  ativo: true,
  atualizadoEm: true,
} as const;

const TETO_DE_ATIVOS = `Até ${ENSINAMENTOS_ATIVOS} ensinamentos ativos: desative um antes`;

/** Cadastro dos ensinamentos (Lote 6), da administração e da supervisão. */
@Injectable()
export class EnsinamentosService {
  constructor(private readonly prisma: PrismaService) {}

  async listar(autor: UsuarioAutenticado): Promise<EnsinamentoPublico[]> {
    return this.prisma.paraClinica(autor.clinicaId).ensinamento.findMany({
      orderBy: { criadoEm: 'asc' },
      select: CAMPOS,
    });
  }

  /** Os textos ativos, na ordem em que foram ensinados, para o modelo. */
  async ativos(clinicaId: string): Promise<string[]> {
    const ativos = await this.prisma
      .paraClinica(clinicaId)
      .ensinamento.findMany({
        where: { ativo: true },
        orderBy: { criadoEm: 'asc' },
        take: ENSINAMENTOS_ATIVOS,
        select: { texto: true },
      });

    return ativos.map(({ texto }) => texto);
  }

  async criar(
    autor: UsuarioAutenticado,
    dados: DadosDoEnsinamento,
  ): Promise<EnsinamentoPublico> {
    const problema = problemaNoEnsinamento(dados, true);
    if (problema) throw new BadRequestException(problema);

    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const ativo = (dados.ativo as boolean | undefined) ?? true;

    if ((await prisma.ensinamento.count()) >= ENSINAMENTOS_POR_EMPRESA) {
      throw new BadRequestException(
        `Limite de ${ENSINAMENTOS_POR_EMPRESA} ensinamentos: apague os que não servem mais`,
      );
    }
    if (
      ativo &&
      (await prisma.ensinamento.count({ where: { ativo: true } })) >=
        ENSINAMENTOS_ATIVOS
    ) {
      throw new BadRequestException(TETO_DE_ATIVOS);
    }

    return prisma.ensinamento.create({
      data: {
        clinicaId: autor.clinicaId,
        texto: (dados.texto as string).trim(),
        ativo,
      },
      select: CAMPOS,
    });
  }

  async atualizar(
    autor: UsuarioAutenticado,
    id: string,
    dados: DadosDoEnsinamento,
  ): Promise<EnsinamentoPublico> {
    const problema = problemaNoEnsinamento(dados, false);
    if (problema) throw new BadRequestException(problema);

    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const atual = await prisma.ensinamento.findFirst({
      where: { id },
      select: { ativo: true },
    });

    if (!atual) throw new NotFoundException('Ensinamento não encontrado');

    if (
      dados.ativo === true &&
      !atual.ativo &&
      (await prisma.ensinamento.count({ where: { ativo: true } })) >=
        ENSINAMENTOS_ATIVOS
    ) {
      throw new BadRequestException(TETO_DE_ATIVOS);
    }

    return prisma.ensinamento.update({
      where: { id },
      data: {
        ...(dados.texto !== undefined
          ? { texto: (dados.texto as string).trim() }
          : {}),
        ...(dados.ativo !== undefined ? { ativo: dados.ativo as boolean } : {}),
      },
      select: CAMPOS,
    });
  }

  async apagar(autor: UsuarioAutenticado, id: string): Promise<void> {
    const { count } = await this.prisma
      .paraClinica(autor.clinicaId)
      .ensinamento.deleteMany({ where: { id } });

    if (count === 0) throw new NotFoundException('Ensinamento não encontrado');
  }
}
