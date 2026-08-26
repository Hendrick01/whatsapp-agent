import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { CriptoService } from '../cripto/cripto.service';
import {
  escoparPorClinica,
  paraManutencao,
  PrismaDeManutencao,
  PrismaEscopado,
} from './tenant';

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

  /** Cliente de manutencao, montado sob demanda e reaproveitado. */
  private manutencao?: PrismaDeManutencao;

  /**
   * Chave AES dos campos sensiveis (ETP15). Lida uma vez no boot: uma chave
   * invalida derruba a API na subida, em vez de aparecer como erro de escrita
   * na primeira mensagem recebida.
   */
  private readonly chaveDeCripto: Buffer;

  constructor(cripto: CriptoService) {
    super();
    this.chaveDeCripto = cripto.chaveBruta;
  }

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

    const escopado = escoparPorClinica(this, clinicaId, this.chaveDeCripto);
    this.escopados.set(clinicaId, escopado);

    return escopado;
  }

  /**
   * Cliente das varreduras periodicas, que procuram em todas as clinicas de uma
   * vez (auto-liberacao da fila, automacoes da ETP14). Decifra os campos da
   * ETP15, mas **nao** escopa por clinica: quem chama le o `clinicaId` de cada
   * linha e usa `paraClinica()` para escrever. Fora das varreduras, use
   * `paraClinica()`.
   */
  paraManutencao(): PrismaDeManutencao {
    this.manutencao ??= paraManutencao(this, this.chaveDeCripto);

    return this.manutencao;
  }

  /** Ping usado pelo healthcheck. */
  async ping(): Promise<void> {
    await this.$queryRaw`SELECT 1`;
  }
}
