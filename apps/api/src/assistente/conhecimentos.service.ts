import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  OrigemDoConhecimento,
  Prisma,
  TipoDeConhecimento,
} from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import {
  CONHECIMENTOS_POR_EMPRESA,
  CONTEUDO_PARA_SAIR_SOZINHO,
  DadosDoConhecimento,
  ItemDeConhecimento,
  limparPalavrasChave,
  problemaNoConhecimento,
} from './conhecimento';
import { rascunhoDaCorrecao, RascunhoDeConhecimento } from './correcao';

export interface ConhecimentoPublico {
  id: string;
  tipo: TipoDeConhecimento;
  titulo: string;
  conteudo: string;
  palavrasChave: string[];
  ativo: boolean;
  respondeSozinha: boolean;
  origem: OrigemDoConhecimento;
  atualizadoEm: Date;
}

const CAMPOS = {
  id: true,
  tipo: true,
  titulo: true,
  conteudo: true,
  palavrasChave: true,
  ativo: true,
  respondeSozinha: true,
  origem: true,
  atualizadoEm: true,
} as const;

/** Texto longo demais para sair sozinho? A mensagem, ou null. */
function longoParaSairSozinho(
  respondeSozinha: boolean,
  conteudo: string,
): string | null {
  return respondeSozinha && conteudo.trim().length > CONTEUDO_PARA_SAIR_SOZINHO
    ? `Para responder sozinha, o texto vai até ${CONTEUDO_PARA_SAIR_SOZINHO} caracteres`
    : null;
}

const JA_ENSINADA = 'Essa correção já virou conhecimento';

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
        respondeSozinha: true,
        atualizadoEm: true,
      },
    });
  }

  async criar(
    autor: UsuarioAutenticado,
    dados: DadosDoConhecimento,
  ): Promise<ConhecimentoPublico> {
    const problema =
      problemaNoConhecimento(dados, true) ??
      longoParaSairSozinho(
        (dados.respondeSozinha as boolean | undefined) ?? false,
        dados.conteudo as string,
      );
    if (problema) throw new BadRequestException(problema);

    const prisma = this.prisma.paraClinica(autor.clinicaId);

    if ((await prisma.conhecimento.count()) >= CONHECIMENTOS_POR_EMPRESA) {
      throw new BadRequestException(
        `Limite de ${CONHECIMENTOS_POR_EMPRESA} conhecimentos: apague os que não servem mais`,
      );
    }

    const sugestaoId = dados.sugestaoId as string | undefined;
    if (sugestaoId !== undefined) {
      await this.correcao(autor.clinicaId, sugestaoId);
    }

    try {
      return await prisma.conhecimento.create({
        data: {
          clinicaId: autor.clinicaId,
          tipo: dados.tipo as TipoDeConhecimento,
          titulo: (dados.titulo as string).trim(),
          conteudo: (dados.conteudo as string).trim(),
          palavrasChave: limparPalavrasChave(
            (dados.palavrasChave as string[] | undefined) ?? [],
          ),
          ativo: (dados.ativo as boolean | undefined) ?? true,
          respondeSozinha:
            (dados.respondeSozinha as boolean | undefined) ?? false,
          origem: sugestaoId
            ? OrigemDoConhecimento.CORRECAO
            : OrigemDoConhecimento.MANUAL,
          sugestaoId: sugestaoId ?? null,
        },
        select: CAMPOS,
      });
    } catch (erro) {
      // Duas pessoas ensinando a mesma correção ao mesmo tempo.
      if (
        erro instanceof Prisma.PrismaClientKnownRequestError &&
        erro.code === 'P2002'
      ) {
        throw new ConflictException(JA_ENSINADA);
      }
      throw erro;
    }
  }

  /**
   * Rascunho do "Ensinar isso": a pergunta do cliente e a resposta da equipe,
   * sem dado do cliente. Não grava nada.
   */
  async rascunho(
    autor: UsuarioAutenticado,
    sugestaoId: string,
  ): Promise<RascunhoDeConhecimento> {
    const sugestao = await this.correcao(autor.clinicaId, sugestaoId);

    return rascunhoDaCorrecao({
      pergunta: sugestao.mensagem.texto,
      resposta: sugestao.respostaDoAtendente,
      nomeDoCliente: sugestao.conversa.cliente.nome,
    });
  }

  /** A sugestão existe, a equipe já respondeu e ninguém ensinou ainda. */
  private async correcao(clinicaId: string, sugestaoId: string) {
    const sugestao = await this.prisma
      .paraClinica(clinicaId)
      .sugestaoDoAssistente.findFirst({
        where: { id: sugestaoId },
        select: {
          respostaDoAtendente: true,
          conhecimento: { select: { id: true } },
          mensagem: { select: { texto: true } },
          conversa: { select: { cliente: { select: { nome: true } } } },
        },
      });

    if (!sugestao) throw new NotFoundException('Sugestão não encontrada');
    if (!sugestao.respostaDoAtendente) {
      throw new BadRequestException(
        'A equipe ainda não respondeu essa mensagem',
      );
    }
    if (sugestao.conhecimento) throw new ConflictException(JA_ENSINADA);

    return { ...sugestao, respostaDoAtendente: sugestao.respostaDoAtendente };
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
      select: { conteudo: true, respondeSozinha: true },
    });

    if (!atual) throw new NotFoundException('Conhecimento não encontrado');

    const longo = longoParaSairSozinho(
      (dados.respondeSozinha as boolean | undefined) ?? atual.respondeSozinha,
      (dados.conteudo as string | undefined) ?? atual.conteudo,
    );
    if (longo) throw new BadRequestException(longo);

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
        ...(dados.respondeSozinha !== undefined
          ? { respondeSozinha: dados.respondeSozinha as boolean }
          : {}),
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
