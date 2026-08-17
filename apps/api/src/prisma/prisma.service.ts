import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { escoparPorClinica, PrismaEscopado } from './tenant';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  /**
   * Um cliente escopado por clinica e reaproveitado entre requisicoes: sao
   * poucos tenants e o objeto e imutavel, entao nao ha motivo para recriar a
   * extension a cada chamada.
   */
  private readonly escopados = new Map<string, PrismaEscopado>();

  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.logger.log('Conectado ao Postgres');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /**
   * Cliente restrito a uma clinica. Use este em todo servico de dominio, com o
   * `clinicaId` que veio do token — nunca um id do corpo da requisicao.
   */
  paraClinica(clinicaId: string): PrismaEscopado {
    const existente = this.escopados.get(clinicaId);

    if (existente) {
      return existente;
    }

    const escopado = escoparPorClinica(this, clinicaId);
    this.escopados.set(clinicaId, escopado);

    return escopado;
  }

  /** Ping usado pelo healthcheck. */
  async ping(): Promise<void> {
    await this.$queryRaw`SELECT 1`;
  }
}
