import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PapelUsuario, Prisma, Unidade } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import {
  normalizarCodigo,
  problemaNoCodigo,
  problemaNoEndereco,
  problemaNoNome,
  problemaNoPonto,
  UNIDADES_POR_CLINICA,
} from './unidade';

export interface UnidadePublica {
  id: string;
  nome: string;
  codigo: string;
  endereco: string | null;
  latitude: number | null;
  longitude: number | null;
  ativa: boolean;
  ordem: number;
}

interface DadosDaUnidade {
  nome?: string;
  codigo?: string;
  endereco?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  ativa?: boolean;
  ordem?: number;
}

/**
 * Unidades de uma clinica com mais de um endereco (Lote 5, item 22 do
 * comparativo com o guia de plataforma de atendimento).
 *
 * Com duas ou mais ativas, o bot pergunta a unidade na triagem, cada unidade
 * ganha link e QR proprios e a equipe ligada a uma unidade ve so as conversas
 * dela. Com uma ou nenhuma, nada muda para a clinica.
 */
@Injectable()
export class UnidadesService {
  constructor(private readonly prisma: PrismaService) {}

  async listar(autor: UsuarioAutenticado): Promise<UnidadePublica[]> {
    const unidades = await this.prisma
      .paraClinica(autor.clinicaId)
      .unidade.findMany({
        orderBy: [{ ativa: 'desc' }, { ordem: 'asc' }, { nome: 'asc' }],
      });

    return unidades.map(paraPublica);
  }

  /** As que o bot oferece, na ordem da lista. */
  async ativas(clinicaId: string): Promise<UnidadePublica[]> {
    const unidades = await this.prisma.paraClinica(clinicaId).unidade.findMany({
      where: { ativa: true },
      orderBy: [{ ordem: 'asc' }, { nome: 'asc' }],
    });

    return unidades.map(paraPublica);
  }

  async criar(
    autor: UsuarioAutenticado,
    dados: DadosDaUnidade & { nome: string; codigo: string },
  ): Promise<UnidadePublica> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const valida = validar(dados, {});

    await this.conferirTeto(autor.clinicaId);
    const ultima = await prisma.unidade.findFirst({
      orderBy: { ordem: 'desc' },
      select: { ordem: true },
    });

    return comNomeECodigoUnicos(async () =>
      paraPublica(
        await prisma.unidade.create({
          data: {
            clinicaId: autor.clinicaId,
            nome: valida.nome!,
            codigo: valida.codigo!,
            endereco: valida.endereco ?? null,
            latitude: valida.latitude ?? null,
            longitude: valida.longitude ?? null,
            ordem: (ultima?.ordem ?? -1) + 1,
          },
        }),
      ),
    );
  }

  async atualizar(
    autor: UsuarioAutenticado,
    id: string,
    dados: DadosDaUnidade,
  ): Promise<UnidadePublica> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const atual = await prisma.unidade.findUnique({ where: { id } });

    if (!atual) {
      throw new NotFoundException('Unidade não encontrada');
    }

    const valida = validar(dados, atual);

    if (dados.ativa === true && !atual.ativa) {
      await this.conferirTeto(autor.clinicaId);
    }

    return comNomeECodigoUnicos(async () =>
      paraPublica(
        await prisma.unidade.update({
          where: { id },
          data: {
            ...(valida.nome !== undefined ? { nome: valida.nome } : {}),
            ...(valida.codigo !== undefined ? { codigo: valida.codigo } : {}),
            ...(valida.endereco !== undefined
              ? { endereco: valida.endereco }
              : {}),
            ...(valida.latitude !== undefined
              ? { latitude: valida.latitude, longitude: valida.longitude }
              : {}),
            ...(dados.ativa !== undefined ? { ativa: dados.ativa } : {}),
            ...(dados.ordem !== undefined ? { ordem: dados.ordem } : {}),
          },
        }),
      ),
    );
  }

  /**
   * Confere que todos os ids sao unidades desta clinica, para o vinculo de
   * quem atende (UsuariosService). Desativada vale: a pessoa continua ligada
   * a ela ate alguem mudar.
   */
  async conferirIds(clinicaId: string, ids: string[]): Promise<string[]> {
    const unicos = [...new Set(ids)];

    if (unicos.length === 0) {
      return [];
    }

    const achadas = await this.prisma
      .paraClinica(clinicaId)
      .unidade.count({ where: { id: { in: unicos } } });

    if (achadas !== unicos.length) {
      throw new BadRequestException('Unidade não encontrada nesta empresa');
    }

    return unicos;
  }

  /**
   * Unidades a que a pessoa esta restrita (Lote 5); vazio = ve todas. Lido do
   * banco a cada vez, e nao do token: a troca feita pelo admin vale na hora.
   * O admin ve todas sempre, para a clinica nunca ficar sem quem enxergue
   * tudo.
   */
  async unidadesDe(autor: {
    id: string;
    clinicaId: string;
    papel: PapelUsuario;
  }): Promise<string[]> {
    if (autor.papel === PapelUsuario.ADMIN) {
      return [];
    }

    const usuario = await this.prisma
      .paraClinica(autor.clinicaId)
      .usuario.findUnique({
        where: { id: autor.id },
        select: { unidadeIds: true },
      });

    return usuario?.unidadeIds ?? [];
  }

  /**
   * Filtro de conversas para quem pede, ou `null` quando ve todas. Entra
   * sempre dentro de um AND, para nao brigar com o OR de quem chama.
   */
  async filtroDeConversas(
    autor: UsuarioAutenticado,
  ): Promise<Prisma.ConversaWhereInput | null> {
    const ids = await this.unidadesDe(autor);

    return ids.length === 0
      ? null
      : { OR: [{ unidadeId: null }, { unidadeId: { in: ids } }] };
  }

  /** 404 quando a conversa e de unidade que a pessoa nao atende. */
  async conferirConversa(
    autor: UsuarioAutenticado,
    conversaId: string,
  ): Promise<void> {
    const filtro = await this.filtroDeConversas(autor);

    if (!filtro) {
      return;
    }

    const visivel = await this.prisma
      .paraClinica(autor.clinicaId)
      .conversa.count({ where: { id: conversaId, AND: [filtro] } });

    if (visivel === 0) {
      throw new NotFoundException('Conversa nao encontrada');
    }
  }

  async unidadeDaConversa(
    clinicaId: string,
    conversaId: string,
  ): Promise<string | null> {
    const conversa = await this.prisma
      .paraClinica(clinicaId)
      .conversa.findUnique({
        where: { id: conversaId },
        select: { unidadeId: true },
      });

    return conversa?.unidadeId ?? null;
  }

  /** O teto vem da lista do WhatsApp: 10 linhas. Conta so as ativas. */
  private async conferirTeto(clinicaId: string): Promise<void> {
    const ativas = await this.prisma
      .paraClinica(clinicaId)
      .unidade.count({ where: { ativa: true } });

    if (ativas >= UNIDADES_POR_CLINICA) {
      throw new BadRequestException(
        `A lista do WhatsApp mostra no máximo ${UNIDADES_POR_CLINICA} unidades; desative uma antes`,
      );
    }
  }
}

/**
 * Apara, normaliza e confere o que veio. `atual` e o que ja esta gravado, para
 * conferir latitude e longitude juntas quando so uma muda.
 */
function validar(
  dados: DadosDaUnidade,
  atual: Partial<Pick<Unidade, 'latitude' | 'longitude'>>,
): DadosDaUnidade {
  const saida: DadosDaUnidade = {};

  if (dados.nome !== undefined) {
    saida.nome = dados.nome.trim().replace(/\s+/g, ' ');
    erroSe(problemaNoNome(saida.nome));
  }

  if (dados.codigo !== undefined) {
    saida.codigo = normalizarCodigo(dados.codigo);
    erroSe(problemaNoCodigo(saida.codigo));
  }

  if (dados.endereco !== undefined) {
    const endereco = dados.endereco?.trim().replace(/\s+/g, ' ') ?? '';
    erroSe(problemaNoEndereco(endereco));
    saida.endereco = endereco === '' ? null : endereco;
  }

  if (dados.latitude !== undefined || dados.longitude !== undefined) {
    const latitude =
      dados.latitude !== undefined ? dados.latitude : (atual.latitude ?? null);
    const longitude =
      dados.longitude !== undefined
        ? dados.longitude
        : (atual.longitude ?? null);
    erroSe(problemaNoPonto(latitude, longitude));
    saida.latitude = latitude;
    saida.longitude = longitude;
  }

  return saida;
}

function erroSe(problema: string | null): void {
  if (problema) {
    throw new BadRequestException(problema);
  }
}

async function comNomeECodigoUnicos<T>(gravar: () => Promise<T>): Promise<T> {
  try {
    return await gravar();
  } catch (erro) {
    if (
      erro instanceof Prisma.PrismaClientKnownRequestError &&
      erro.code === 'P2002'
    ) {
      const campos = JSON.stringify(erro.meta?.target ?? '');
      throw new ConflictException(
        campos.includes('codigo')
          ? 'Já existe uma unidade com esse código'
          : 'Já existe uma unidade com esse nome',
      );
    }

    throw erro;
  }
}

export function paraPublica(unidade: Unidade): UnidadePublica {
  return {
    id: unidade.id,
    nome: unidade.nome,
    codigo: unidade.codigo,
    endereco: unidade.endereco,
    latitude: unidade.latitude,
    longitude: unidade.longitude,
    ativa: unidade.ativa,
    ordem: unidade.ordem,
  };
}
