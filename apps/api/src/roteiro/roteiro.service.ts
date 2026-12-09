import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Textos, BOTOES_CONSENTIMENTO } from '../atendimento/triagem.mensagens';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import {
  CHAVES_DE_TEXTO,
  ChaveDeTexto,
  LIMITES_DO_ROTEIRO,
  ModeloDoRoteiro,
  mudancas,
  ProblemaDoRoteiro,
  roteiroGuardado,
  roteiroPadrao,
  RoteiroDoBot,
  TEXTOS_EDITAVEIS,
  validarRoteiro,
  VariavelDoTexto,
} from './roteiro';

export interface DefinicaoPublica {
  chave: ChaveDeTexto;
  rotulo: string;
  quando: string;
  variaveis: readonly VariavelDoTexto[];
  maximo: number;
}

/** O que o editor do painel precisa para editar e mostrar a previa. */
export interface RoteiroPublico {
  /** Versao em uso; `null` enquanto a clinica nao editou nada. */
  numero: number | null;
  roteiro: RoteiroDoBot;
  padrao: RoteiroDoBot;
  definicoes: DefinicaoPublica[];
  limites: typeof LIMITES_DO_ROTEIRO;
  /** O que a previa mostra mas a clinica nao edita (ETP15). */
  fixos: {
    nomeDaClinica: string;
    consentimento: string;
    botoesConsentimento: string[];
  };
}

export interface VersaoPublica {
  numero: number;
  criadoEm: Date;
  autor: string | null;
  restauradaDe: number | null;
  mudancas: string[];
}

/** Quantas versoes o historico mostra. As antigas continuam guardadas. */
const HISTORICO_VISIVEL = 50;

/**
 * Roteiro do bot por clinica (Lote 3, item 21 do comparativo com o guia).
 *
 * Cada gravacao e uma versao nova; a de maior numero e a que vale. Duas
 * pessoas editando ao mesmo tempo nao se atropelam: quem grava diz sobre qual
 * versao editou, e se outra entrou no meio a segunda recebe 409 em vez de
 * apagar o trabalho da primeira sem saber.
 */
@Injectable()
export class RoteiroService {
  constructor(private readonly prisma: PrismaService) {}

  /** O roteiro que o bot usa agora. */
  async doBot(clinicaId: string): Promise<RoteiroDoBot> {
    const [versao, modelo] = await Promise.all([
      this.prisma.paraClinica(clinicaId).roteiroVersao.findFirst({
        orderBy: { numero: 'desc' },
        select: { conteudo: true },
      }),
      this.modelo(clinicaId),
    ]);

    return versao
      ? roteiroGuardado(versao.conteudo, modelo)
      : roteiroPadrao(modelo);
  }

  /** De onde vem o padrao desta empresa (Lote 7). */
  private async modelo(clinicaId: string): Promise<ModeloDoRoteiro> {
    const clinica = await this.prisma.clinica.findUnique({
      where: { id: clinicaId },
      select: { modeloDoRoteiro: true },
    });

    return clinica?.modeloDoRoteiro ?? 'GERAL';
  }

  async atual(autor: UsuarioAutenticado): Promise<RoteiroPublico> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const [versao, clinica] = await Promise.all([
      prisma.roteiroVersao.findFirst({
        orderBy: { numero: 'desc' },
        select: { numero: true, conteudo: true },
      }),
      this.prisma.clinica.findUniqueOrThrow({
        where: { id: autor.clinicaId },
        select: { nome: true, modeloDoRoteiro: true },
      }),
    ]);
    const padrao = roteiroPadrao(clinica.modeloDoRoteiro);

    return {
      numero: versao?.numero ?? null,
      roteiro: versao
        ? roteiroGuardado(versao.conteudo, clinica.modeloDoRoteiro)
        : padrao,
      padrao,
      definicoes: CHAVES_DE_TEXTO.map((chave) => {
        const { rotulo, quando, variaveis, maximo } = TEXTOS_EDITAVEIS[chave];
        return { chave, rotulo, quando, variaveis, maximo };
      }),
      limites: LIMITES_DO_ROTEIRO,
      fixos: {
        nomeDaClinica: clinica.nome,
        consentimento: Textos.consentimento(clinica.nome),
        botoesConsentimento: BOTOES_CONSENTIMENTO.map((botao) => botao.titulo),
      },
    };
  }

  async historico(autor: UsuarioAutenticado): Promise<VersaoPublica[]> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    // Uma a mais que o visivel, para a mais antiga mostrada saber o que mudou.
    const versoes = await prisma.roteiroVersao.findMany({
      orderBy: { numero: 'desc' },
      take: HISTORICO_VISIVEL + 1,
      select: {
        numero: true,
        conteudo: true,
        criadoEm: true,
        autorId: true,
        restauradaDe: true,
      },
    });

    const [autores, modelo] = await Promise.all([
      this.nomesDosAutores(
        autor.clinicaId,
        versoes.map((versao) => versao.autorId),
      ),
      this.modelo(autor.clinicaId),
    ]);

    return versoes.slice(0, HISTORICO_VISIVEL).map((versao, indice) => {
      const anterior = versoes[indice + 1];

      return {
        numero: versao.numero,
        criadoEm: versao.criadoEm,
        autor: (versao.autorId && autores.get(versao.autorId)) ?? null,
        restauradaDe: versao.restauradaDe,
        mudancas: mudancas(
          anterior
            ? roteiroGuardado(anterior.conteudo, modelo)
            : roteiroPadrao(modelo),
          roteiroGuardado(versao.conteudo, modelo),
        ),
      };
    });
  }

  async versao(
    autor: UsuarioAutenticado,
    numero: number,
  ): Promise<{ numero: number; roteiro: RoteiroDoBot }> {
    const versao = await this.prisma
      .paraClinica(autor.clinicaId)
      .roteiroVersao.findUnique({
        where: { clinicaId_numero: { clinicaId: autor.clinicaId, numero } },
        select: { numero: true, conteudo: true },
      });

    if (!versao) {
      throw new NotFoundException(`Versão ${numero} não encontrada`);
    }

    return {
      numero,
      roteiro: roteiroGuardado(
        versao.conteudo,
        await this.modelo(autor.clinicaId),
      ),
    };
  }

  /**
   * Grava o roteiro editado. `base` e a versao que a pessoa abriu para editar
   * (`null` se abriu o padrao).
   */
  async salvar(
    autor: UsuarioAutenticado,
    entrada: unknown,
    base: number | null,
  ): Promise<RoteiroPublico> {
    const { roteiro, problemas } = validarRoteiro(
      entrada,
      await this.modelo(autor.clinicaId),
    );

    if (problemas.length > 0) {
      throw new BadRequestException({
        message: problemas[0].mensagem,
        problemas,
      } satisfies { message: string; problemas: ProblemaDoRoteiro[] });
    }

    return this.gravar(autor, roteiro, base, null);
  }

  /** Volta a uma versao antiga gravando uma nova, copiada dela. */
  async restaurar(
    autor: UsuarioAutenticado,
    numero: number,
    base: number | null,
  ): Promise<RoteiroPublico> {
    const { roteiro } = await this.versao(autor, numero);

    return this.gravar(autor, roteiro, base, numero);
  }

  private async gravar(
    autor: UsuarioAutenticado,
    roteiro: RoteiroDoBot,
    base: number | null,
    restauradaDe: number | null,
  ): Promise<RoteiroPublico> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const [ultima, modelo] = await Promise.all([
      prisma.roteiroVersao.findFirst({
        orderBy: { numero: 'desc' },
        select: { numero: true, conteudo: true },
      }),
      this.modelo(autor.clinicaId),
    ]);
    const emUso = ultima?.numero ?? null;

    if (emUso !== base) {
      throw new ConflictException(
        'Outra pessoa salvou o roteiro enquanto você editava. Recarregue para ver a versão nova antes de salvar.',
      );
    }

    const atual = ultima
      ? roteiroGuardado(ultima.conteudo, modelo)
      : roteiroPadrao(modelo);

    // Salvar sem mudar nada nao enche o historico de versoes iguais.
    if (mudancas(atual, roteiro).length > 0) {
      try {
        await prisma.roteiroVersao.create({
          data: {
            clinicaId: autor.clinicaId,
            numero: (emUso ?? 0) + 1,
            conteudo: roteiro as unknown as Prisma.InputJsonValue,
            autorId: autor.id,
            restauradaDe,
          },
        });
      } catch (erro) {
        // Duas gravacoes sobre a mesma base no mesmo instante: a unique decide.
        if (
          erro instanceof Prisma.PrismaClientKnownRequestError &&
          erro.code === 'P2002'
        ) {
          throw new ConflictException(
            'Outra pessoa salvou o roteiro no mesmo instante. Recarregue antes de salvar.',
          );
        }

        throw erro;
      }
    }

    return this.atual(autor);
  }

  private async nomesDosAutores(
    clinicaId: string,
    ids: (string | null)[],
  ): Promise<Map<string, string>> {
    const unicos = [...new Set(ids.filter((id): id is string => !!id))];

    if (unicos.length === 0) return new Map();

    const usuarios = await this.prisma.paraClinica(clinicaId).usuario.findMany({
      where: { id: { in: unicos } },
      select: { id: true, nome: true },
    });

    return new Map(usuarios.map((usuario) => [usuario.id, usuario.nome]));
  }
}
