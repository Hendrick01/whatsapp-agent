import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UsuarioAutenticado } from '../auth/auth.types';
import { CustoMetaConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import { PrismaEscopado } from '../prisma/tenant';
import {
  emReais,
  GrupoDeCobranca,
  inicioDoMes,
  ResumoDeCusto,
  resumirCusto,
  tetoDaEmpresa,
} from './custo-meta';
import { Periodo } from './metricas.service';

export interface CustoMeta extends ResumoDeCusto {
  periodo: Periodo;
  /** Mes corrente no fuso da clinica, para o aviso de teto. */
  mesAtual: {
    de: Date;
    total: number;
    limite: number | null;
    acimaDoLimite: boolean;
  };
  /** Preco usado por categoria, para a tela mostrar de onde veio o numero. */
  precos: Record<string, number>;
}

/**
 * Custo estimado das mensagens na Meta (Lote 1).
 *
 * Fica fora do `MetricasService` de proposito: e outra pergunta ("quanto a
 * clinica gastou com a Meta", que decide o que cobrar dela no SaaS), com outra
 * fonte (o `pricing` dos callbacks) e outra unidade (reais por mensagem).
 */
@Injectable()
export class CustoMetaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async resumo(
    autor: UsuarioAutenticado,
    periodo: Periodo,
    agora: Date = new Date(),
  ): Promise<CustoMeta> {
    const { precos, alertaMensal } =
      this.config.getOrThrow<CustoMetaConfig>('custoMeta');
    const prisma = this.prisma.paraClinica(autor.clinicaId);

    const clinica = await this.prisma.clinica.findUniqueOrThrow({
      where: { id: autor.clinicaId },
      select: { fusoHorario: true, tetoCustoMetaMes: true },
    });
    // O teto da empresa, se o operador definiu um (Lote 9); senao o do .env.
    const limite = tetoDaEmpresa(
      emReais(clinica.tetoCustoMetaMes),
      alertaMensal,
    );
    const comecoDoMes = inicioDoMes(agora, clinica.fusoHorario);

    const [doPeriodo, doMes] = await Promise.all([
      this.grupos(prisma, periodo.de, periodo.ate),
      this.grupos(prisma, comecoDoMes, agora),
    ]);

    const resumo = resumirCusto(doPeriodo, precos);
    const totalDoMes = resumirCusto(doMes, precos).total;

    return {
      periodo: { de: periodo.de, ate: periodo.ate },
      ...resumo,
      mesAtual: {
        de: comecoDoMes,
        total: totalDoMes,
        limite,
        acimaDoLimite: limite !== null && totalDoMes > limite,
      },
      precos,
    };
  }

  /** Mensagens com cobranca informada, por categoria e cobrada/gratuita. */
  private async grupos(
    prisma: PrismaEscopado,
    de: Date,
    ate: Date,
  ): Promise<GrupoDeCobranca[]> {
    const linhas = await prisma.mensagem.groupBy({
      by: ['cobrancaCategoria', 'cobrada'],
      where: {
        enviadaEm: { gte: de, lte: ate },
        cobrancaCategoria: { not: null },
        cobrada: { not: null },
      },
      _count: { _all: true },
    });

    return linhas.map((linha) => ({
      categoria: linha.cobrancaCategoria ?? '',
      cobrada: linha.cobrada === true,
      mensagens: linha._count._all,
    }));
  }
}
