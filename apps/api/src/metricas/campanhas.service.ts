import { Injectable, NotFoundException } from '@nestjs/common';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';

export interface CampanhaPublica {
  id: string;
  nome: string;
  canal: string;
  ativa: boolean;
  investimento: number | null;
  leads: number;
}

/**
 * Cadastro minimo de campanhas, que existe porque o ROI da ETP12 precisa do
 * investimento.
 *
 * As campanhas em si nascem sozinhas na Fase 5 (cada anuncio novo vira uma), e
 * a ETP10 nao pediu tela de cadastro. O que faltava era um lugar para a clinica
 * dizer quanto gastou — sem isso, metade da ETP12 nao teria numero.
 */
@Injectable()
export class CampanhasService {
  constructor(private readonly prisma: PrismaService) {}

  async listar(autor: UsuarioAutenticado): Promise<CampanhaPublica[]> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);

    const campanhas = await prisma.campanha.findMany({
      orderBy: { criadoEm: 'asc' },
      select: {
        id: true,
        nome: true,
        canal: true,
        ativa: true,
        investimento: true,
        _count: { select: { clientes: true } },
      },
    });

    return campanhas.map((campanha) => ({
      id: campanha.id,
      nome: campanha.nome,
      canal: campanha.canal,
      ativa: campanha.ativa,
      investimento:
        campanha.investimento === null ? null : Number(campanha.investimento),
      leads: campanha._count.clientes,
    }));
  }

  /** Registra quanto ja foi investido na campanha (total acumulado). */
  async definirInvestimento(
    autor: UsuarioAutenticado,
    id: string,
    investimento: number | null,
  ): Promise<CampanhaPublica> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);

    const existe = await prisma.campanha.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!existe) {
      throw new NotFoundException('Campanha nao encontrada');
    }

    await prisma.campanha.update({ where: { id }, data: { investimento } });

    const campanhas = await this.listar(autor);

    return campanhas.find((campanha) => campanha.id === id)!;
  }
}
