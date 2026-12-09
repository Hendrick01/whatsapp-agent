import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TipoDeConhecimento } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import {
  CONHECIMENTOS_POR_EMPRESA,
  DadosDoConhecimento,
  ItemDeConhecimento,
  limparPalavrasChave,
  problemaNoConhecimento,
} from './conhecimento';

export interface ConhecimentoPublico {
  id: string;
  tipo: TipoDeConhecimento;
  titulo: string;
  conteudo: string;
  palavrasChave: string[];
  ativo: boolean;
  atualizadoEm: Date;
}

const CAMPOS = {
  id: true,
  tipo: true,
  titulo: true,
  conteudo: true,
  palavrasChave: true,
  ativo: true,
  atualizadoEm: true,
} as const;

/**
 * Cadastro do que a secretária sabe (Lote 6). Administração e supervisão
 * editam; vale a partir da próxima mensagem, sem treino nem espera.
 */
@Injectable()
export class ConhecimentosService {
  constructor(private readonly prisma: PrismaService) {}

  async listar(autor: UsuarioAutenticado): Promise<ConhecimentoPublico[]> {
    return this.prisma.paraClinica(autor.clinicaId).conhecimento.findMany({
      orderBy: [{ tipo: 'asc' }, { titulo: 'asc' }],
      select: CAMPOS,
    });
  }

  /** Os ativos, para escolher o que vai ao modelo. */
  async ativos(clinicaId: string): Promise<ItemDeConhecimento[]> {
    return this.prisma.paraClinica(clinicaId).conhecimento.findMany({
      where: { ativo: true },
      select: {
        id: true,
        tipo: true,
        titulo: true,
        conteudo: true,
        palavrasChave: true,
        atualizadoEm: true,
      },
    });
  }

  async criar(
    autor: UsuarioAutenticado,
    dados: DadosDoConhecimento,
  ): Promise<ConhecimentoPublico> {
    const problema = problemaNoConhecimento(dados, true);
    if (problema) throw new BadRequestException(problema);

    const prisma = this.prisma.paraClinica(autor.clinicaId);

    if ((await prisma.conhecimento.count()) >= CONHECIMENTOS_POR_EMPRESA) {
      throw new BadRequestException(
        `Limite de ${CONHECIMENTOS_POR_EMPRESA} conhecimentos: apague os que não servem mais`,
      );
    }

    return prisma.conhecimento.create({
      data: {
        clinicaId: autor.clinicaId,
        tipo: dados.tipo as TipoDeConhecimento,
        titulo: (dados.titulo as string).trim(),
        conteudo: (dados.conteudo as string).trim(),
        palavrasChave: limparPalavrasChave(
          (dados.palavrasChave as string[] | undefined) ?? [],
        ),
        ativo: (dados.ativo as boolean | undefined) ?? true,
      },
      select: CAMPOS,
    });
  }

  async atualizar(
    autor: UsuarioAutenticado,
    id: string,
    dados: DadosDoConhecimento,
  ): Promise<ConhecimentoPublico> {
    const problema = problemaNoConhecimento(dados, false);
    if (problema) throw new BadRequestException(problema);

    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const atual = await prisma.conhecimento.findFirst({
      where: { id },
      select: { id: true },
    });

    if (!atual) throw new NotFoundException('Conhecimento não encontrado');

    return prisma.conhecimento.update({
      where: { id },
      data: {
        ...(dados.tipo !== undefined
          ? { tipo: dados.tipo as TipoDeConhecimento }
          : {}),
        ...(dados.titulo !== undefined
          ? { titulo: (dados.titulo as string).trim() }
          : {}),
        ...(dados.conteudo !== undefined
          ? { conteudo: (dados.conteudo as string).trim() }
          : {}),
        ...(dados.palavrasChave !== undefined
          ? {
              palavrasChave: limparPalavrasChave(
                dados.palavrasChave as string[],
              ),
            }
          : {}),
        ...(dados.ativo !== undefined ? { ativo: dados.ativo as boolean } : {}),
      },
      select: CAMPOS,
    });
  }

  /** Apaga de vez: é texto da empresa, não histórico de atendimento. */
  async apagar(autor: UsuarioAutenticado, id: string): Promise<void> {
    const { count } = await this.prisma
      .paraClinica(autor.clinicaId)
      .conhecimento.deleteMany({ where: { id } });

    if (count === 0) throw new NotFoundException('Conhecimento não encontrado');
  }
}
