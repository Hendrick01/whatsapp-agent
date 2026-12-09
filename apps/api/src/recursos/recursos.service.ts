import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  NomeDoRecurso,
  RecursosDaClinica,
  recursosDaClinica,
} from './recursos';

/**
 * Leitura das chaves por clinica (Lote 2). Le sempre do banco: sao poucas
 * clinicas e a chave precisa valer no minuto em que alguem mexe nela.
 */
@Injectable()
export class RecursosService {
  constructor(private readonly prisma: PrismaService) {}

  async daClinica(clinicaId: string): Promise<RecursosDaClinica> {
    const clinica = await this.prisma.clinica.findUnique({
      where: { id: clinicaId },
      select: { recursos: true },
    });

    return recursosDaClinica(clinica?.recursos);
  }

  async ligado(clinicaId: string, recurso: NomeDoRecurso): Promise<boolean> {
    return (await this.daClinica(clinicaId))[recurso];
  }

  /**
   * Clinicas em que o recurso esta desligado, para as varreduras que passam
   * por todas de uma vez filtrarem com `clinicaId: { notIn }`.
   *
   * Filtrar pelo JSON no proprio Postgres seria mais curto e erraria em
   * silencio: com a coluna nula, `NOT (recursos->>'x' = 'false')` da nulo, e a
   * clinica que nunca configurou nada sairia da varredura.
   */
  async clinicasSem(recurso: NomeDoRecurso): Promise<string[]> {
    const clinicas = await this.prisma.clinica.findMany({
      select: { id: true, recursos: true, ativa: true },
    });

    // Empresa desativada pela plataforma (Lote 8) fica fora de tudo.
    return clinicas
      .filter(
        (clinica) =>
          !clinica.ativa || !recursosDaClinica(clinica.recursos)[recurso],
      )
      .map((clinica) => clinica.id);
  }
}
