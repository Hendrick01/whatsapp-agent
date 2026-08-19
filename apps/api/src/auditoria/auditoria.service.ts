import { Injectable, Logger } from '@nestjs/common';
import { PapelUsuario, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface EntradaDeAuditoria {
  clinicaId: string;
  usuarioId?: string | null;
  usuarioEmail?: string | null;
  usuarioPapel?: PapelUsuario | null;
  acao: string;
  recurso: string;
  recursoId?: string | null;
  statusHttp: number;
  manutencao?: boolean;
  detalhes?: Prisma.InputJsonValue;
  ip?: string | null;
  userAgent?: string | null;
}

export interface FiltroDeAuditoria {
  de?: Date;
  ate?: Date;
  usuarioId?: string;
  recurso?: string;
  recursoId?: string;
  apenasManutencao?: boolean;
  limite?: number;
}

/** Teto de uma pagina da consulta de auditoria. */
export const LIMITE_MAXIMO = 500;
const LIMITE_PADRAO = 100;

/**
 * Trilha de auditoria da ETP15.
 *
 * Regra que atravessa o modulo inteiro: **a trilha nunca guarda o valor de um
 * dado sensivel**, so o nome dos campos tocados. Uma auditoria que copia o
 * texto da mensagem ou o nome do paciente vira uma segunda base de dado de
 * saude, sem consentimento proprio e normalmente com menos protecao que a
 * primeira — exatamente o oposto do que a etapa pede.
 *
 * Falha ao gravar nao derruba a requisicao: perder um registro de auditoria e
 * ruim, mas recusar o atendimento por causa disso e pior. A falha vira log de
 * erro do servidor, que e onde a operacao percebe.
 */
@Injectable()
export class AuditoriaService {
  private readonly logger = new Logger(AuditoriaService.name);

  constructor(private readonly prisma: PrismaService) {}

  async registrar(entrada: EntradaDeAuditoria): Promise<void> {
    try {
      await this.prisma.paraClinica(entrada.clinicaId).logAuditoria.create({
        data: {
          clinicaId: entrada.clinicaId,
          usuarioId: entrada.usuarioId ?? null,
          usuarioEmail: entrada.usuarioEmail ?? null,
          usuarioPapel: entrada.usuarioPapel ?? null,
          acao: entrada.acao,
          recurso: entrada.recurso,
          recursoId: entrada.recursoId ?? null,
          statusHttp: entrada.statusHttp,
          manutencao: entrada.manutencao ?? false,
          detalhes: entrada.detalhes,
          ip: entrada.ip ?? null,
          userAgent: entrada.userAgent ?? null,
        },
      });
    } catch (erro) {
      this.logger.error(
        `Falha ao registrar auditoria de ${entrada.acao}: ${
          erro instanceof Error ? erro.message : String(erro)
        }`,
      );
    }
  }

  async listar(clinicaId: string, filtro: FiltroDeAuditoria = {}) {
    const limite = Math.min(filtro.limite ?? LIMITE_PADRAO, LIMITE_MAXIMO);

    return this.prisma.paraClinica(clinicaId).logAuditoria.findMany({
      where: {
        ...(filtro.de || filtro.ate
          ? {
              criadoEm: {
                ...(filtro.de ? { gte: filtro.de } : {}),
                ...(filtro.ate ? { lte: filtro.ate } : {}),
              },
            }
          : {}),
        ...(filtro.usuarioId ? { usuarioId: filtro.usuarioId } : {}),
        ...(filtro.recurso ? { recurso: filtro.recurso } : {}),
        ...(filtro.recursoId ? { recursoId: filtro.recursoId } : {}),
        ...(filtro.apenasManutencao ? { manutencao: true } : {}),
      },
      orderBy: { criadoEm: 'desc' },
      take: limite,
    });
  }
}
