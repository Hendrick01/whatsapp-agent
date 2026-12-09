import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, RemetenteMensagem, StatusEntrega } from '@prisma/client';
import { CustoMetaConfig } from '../config/configuration';
import {
  emReais,
  ResumoDeCusto,
  resumirCusto,
  tetoDaEmpresa,
} from '../metricas/custo-meta';
import { PrismaService } from '../prisma/prisma.service';
import {
  ACEITAS_PELA_META,
  ContagemDeMensagens,
  contarMensagens,
  FUSO_PADRAO,
  limitesDoMes,
  mesDe,
  somarReais,
} from './uso';

/** Uma empresa no mes, como o operador a ve em Uso e custo. */
export interface UsoDaEmpresa {
  id: string;
  nome: string;
  slug: string;
  ativa: boolean;
  fusoHorario: string;
  /** O mes no relogio da empresa: `[de, ate)`. */
  periodo: { de: Date; ate: Date };
  /** Conversas abertas no mes. */
  conversas: number;
  mensagens: ContagemDeMensagens;
  custo: ResumoDeCusto & {
    /** Aceitas pela Meta e ainda sem o `pricing` do callback de status. */
    aguardandoMeta: number;
  };
  teto: {
    /** Reais no mes; `null` = sem aviso. */
    valor: number | null;
    /** Definido pelo operador so para esta empresa; senao vem do `.env`. */
    proprio: boolean;
    acima: boolean;
  };
}

export interface UsoDoMes {
  mes: string;
  /** Preco por categoria usado na estimativa (do `.env`). */
  precos: Record<string, number>;
  /** Teto de quem nao tem um proprio (`META_ALERTA_CUSTO_MES`); `null` = sem aviso. */
  tetoPadrao: number | null;
  empresas: UsoDaEmpresa[];
  total: ContagemDeMensagens & {
    conversas: number;
    cobradas: number;
    gratuitas: number;
    aguardandoMeta: number;
    custo: number;
    /** Alguma empresa tem mensagem cobrada em categoria sem preco. */
    incompleto: boolean;
    /** Quantas empresas passaram do teto. */
    acimaDoTeto: number;
  };
}

const ACEITAS = [...ACEITAS_PELA_META] as StatusEntrega[];

/**
 * Uso e custo de todas as empresas num mes (Lote 9), para o operador cobrar e
 * decidir quem paga a Meta (ETP2).
 *
 * O custo e a mesma estimativa do painel de cada empresa (Lote 1): mensagens
 * que a Meta marcou como cobradas, vezes o preco da categoria no `.env`. Cada
 * empresa conta o mes no proprio fuso, como o aviso de teto do painel dela.
 *
 * So contagens: le pelo cliente cru, sem decifrar nada, e nao devolve texto de
 * mensagem nem dado de cliente.
 */
@Injectable()
export class UsoDaPlataformaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async doMes(mes?: string, agora: Date = new Date()): Promise<UsoDoMes> {
    const { precos, alertaMensal } =
      this.config.getOrThrow<CustoMetaConfig>('custoMeta');
    const mesPedido = mes ?? mesDe(agora, FUSO_PADRAO);

    const linhas = await this.prisma.clinica.findMany({
      orderBy: { criadoEm: 'asc' },
      select: {
        id: true,
        nome: true,
        slug: true,
        ativa: true,
        fusoHorario: true,
        tetoCustoMetaMes: true,
      },
    });

    const empresas = await Promise.all(
      linhas.map(({ tetoCustoMetaMes, ...linha }) => {
        const proprio = emReais(tetoCustoMetaMes);

        return this.daEmpresa(linha, mesPedido, precos, {
          valor: tetoDaEmpresa(proprio, alertaMensal),
          proprio: proprio !== null,
        });
      }),
    );

    return {
      mes: mesPedido,
      precos,
      tetoPadrao: alertaMensal,
      empresas,
      total: totalizar(empresas),
    };
  }

  private async daEmpresa(
    empresa: Pick<UsoDaEmpresa, 'id' | 'nome' | 'slug' | 'ativa' | 'fusoHorario'>,
    mes: string,
    precos: Record<string, number>,
    teto: { valor: number | null; proprio: boolean },
  ): Promise<UsoDaEmpresa> {
    const periodo = limitesDoMes(mes, empresa.fusoHorario);
    const doMes = {
      clinicaId: empresa.id,
      enviadaEm: { gte: periodo.de, lt: periodo.ate },
    } satisfies Prisma.MensagemWhereInput;

    const [conversas, porRemetente, porCobranca, aguardandoMeta] =
      await Promise.all([
        this.prisma.conversa.count({
          where: {
            clinicaId: empresa.id,
            criadoEm: { gte: periodo.de, lt: periodo.ate },
          },
        }),
        this.prisma.mensagem.groupBy({
          by: ['remetente', 'statusEntrega'],
          where: doMes,
          _count: { _all: true },
        }),
        this.prisma.mensagem.groupBy({
          by: ['cobrancaCategoria', 'cobrada'],
          where: {
            ...doMes,
            cobrancaCategoria: { not: null },
            cobrada: { not: null },
          },
          _count: { _all: true },
        }),
        this.prisma.mensagem.count({
          where: {
            ...doMes,
            remetente: { not: RemetenteMensagem.CLIENTE },
            statusEntrega: { in: ACEITAS },
            cobrada: null,
          },
        }),
      ]);

    const custo = resumirCusto(
      porCobranca.map((grupo) => ({
        categoria: grupo.cobrancaCategoria ?? '',
        cobrada: grupo.cobrada === true,
        mensagens: grupo._count._all,
      })),
      precos,
    );

    return {
      ...empresa,
      periodo,
      conversas,
      mensagens: contarMensagens(
        porRemetente.map((grupo) => ({
          remetente: grupo.remetente,
          statusEntrega: grupo.statusEntrega,
          mensagens: grupo._count._all,
        })),
      ),
      custo: { ...custo, aguardandoMeta },
      teto: {
        ...teto,
        acima: teto.valor !== null && custo.total > teto.valor,
      },
    };
  }
}

function totalizar(empresas: UsoDaEmpresa[]): UsoDoMes['total'] {
  const somar = (valor: (empresa: UsoDaEmpresa) => number) =>
    empresas.reduce((soma, empresa) => soma + valor(empresa), 0);

  return {
    conversas: somar((e) => e.conversas),
    recebidas: somar((e) => e.mensagens.recebidas),
    enviadas: somar((e) => e.mensagens.enviadas),
    falharam: somar((e) => e.mensagens.falharam),
    cobradas: somar((e) => e.custo.cobradas),
    gratuitas: somar((e) => e.custo.gratuitas),
    aguardandoMeta: somar((e) => e.custo.aguardandoMeta),
    custo: somarReais(empresas.map((e) => e.custo.total)),
    incompleto: empresas.some((e) => e.custo.incompleto),
    acimaDoTeto: empresas.filter((e) => e.teto.acima).length,
  };
}
