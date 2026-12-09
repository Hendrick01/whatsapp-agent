import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import {
  normalizarAtalho,
  problemaNoAtalho,
  RESPOSTAS_POR_CLINICA,
  TEXTO_MAXIMO,
} from './atalho';

export interface RespostaRapidaPublica {
  id: string;
  atalho: string;
  texto: string;
  atualizadoEm: Date;
}

/**
 * Respostas prontas por clinica (Lote 2, item 7 do comparativo com o guia de
 * plataforma de atendimento): endereco, chave pix, preparo para extracao.
 *
 * Supervisao e administracao cadastram; o atendente so le. O texto sai pelo
 * mesmo caminho da resposta digitada, entao vale tudo que vale nela (janela de
 * 24h, assinatura do atendente, exclusividade de quem assumiu).
 */
@Injectable()
export class RespostasRapidasService {
  constructor(private readonly prisma: PrismaService) {}

  async listar(autor: UsuarioAutenticado): Promise<RespostaRapidaPublica[]> {
    const respostas = await this.prisma
      .paraClinica(autor.clinicaId)
      .respostaRapida.findMany({ orderBy: { atalho: 'asc' } });

    return respostas.map(paraPublica);
  }

  async criar(
    autor: UsuarioAutenticado,
    dados: { atalho: string; texto: string },
  ): Promise<RespostaRapidaPublica> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const atalho = atalhoValido(dados.atalho);
    const texto = textoValido(dados.texto);

    if ((await prisma.respostaRapida.count()) >= RESPOSTAS_POR_CLINICA) {
      throw new BadRequestException(
        `A empresa já tem ${RESPOSTAS_POR_CLINICA} respostas rápidas; apague as que não usa`,
      );
    }

    return comAtalhoUnico(atalho, async () =>
      paraPublica(
        await prisma.respostaRapida.create({
          data: { clinicaId: autor.clinicaId, atalho, texto },
        }),
      ),
    );
  }

  async atualizar(
    autor: UsuarioAutenticado,
    id: string,
    dados: { atalho?: string; texto?: string },
  ): Promise<RespostaRapidaPublica> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    await this.existente(autor, id);

    const atalho =
      dados.atalho !== undefined ? atalhoValido(dados.atalho) : undefined;
    const texto =
      dados.texto !== undefined ? textoValido(dados.texto) : undefined;

    return comAtalhoUnico(atalho ?? '', async () =>
      paraPublica(
        await prisma.respostaRapida.update({
          where: { id },
          data: {
            ...(atalho !== undefined ? { atalho } : {}),
            ...(texto !== undefined ? { texto } : {}),
          },
        }),
      ),
    );
  }

  async remover(autor: UsuarioAutenticado, id: string): Promise<void> {
    await this.existente(autor, id);
    await this.prisma
      .paraClinica(autor.clinicaId)
      .respostaRapida.delete({ where: { id } });
  }

  private async existente(
    autor: UsuarioAutenticado,
    id: string,
  ): Promise<void> {
    const resposta = await this.prisma
      .paraClinica(autor.clinicaId)
      .respostaRapida.findUnique({ where: { id }, select: { id: true } });

    if (!resposta) {
      throw new NotFoundException('Resposta rápida não encontrada');
    }
  }
}

function atalhoValido(bruto: string): string {
  const atalho = normalizarAtalho(bruto);
  const problema = problemaNoAtalho(atalho);

  if (problema) {
    throw new BadRequestException(problema);
  }

  return atalho;
}

function textoValido(bruto: string): string {
  const texto = bruto.trim();

  if (texto === '') {
    throw new BadRequestException('Escreva o texto da resposta');
  }

  if (texto.length > TEXTO_MAXIMO) {
    throw new BadRequestException(
      `O texto passa do limite de ${TEXTO_MAXIMO} caracteres do WhatsApp`,
    );
  }

  return texto;
}

async function comAtalhoUnico<T>(
  atalho: string,
  gravar: () => Promise<T>,
): Promise<T> {
  try {
    return await gravar();
  } catch (erro) {
    if (
      erro instanceof Prisma.PrismaClientKnownRequestError &&
      erro.code === 'P2002'
    ) {
      throw new ConflictException(
        `Já existe uma resposta com o atalho /${atalho}`,
      );
    }

    throw erro;
  }
}

function paraPublica(resposta: {
  id: string;
  atalho: string;
  texto: string;
  atualizadoEm: Date;
}): RespostaRapidaPublica {
  return {
    id: resposta.id,
    atalho: resposta.atalho,
    texto: resposta.texto,
    atualizadoEm: resposta.atualizadoEm,
  };
}
