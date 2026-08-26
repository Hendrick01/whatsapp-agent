import { Injectable } from '@nestjs/common';
import { StatusConversa } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';

export interface ResumoDeAvisos {
  /** Conversas aguardando atendimento na clinica inteira (ETP8). */
  naFila: number;
  /** Da fila, quantas a distribuicao sugeriu para mim (ETP9). */
  sugeridasParaMim: number;
  /** Conversas que assumi e ainda estao abertas. */
  minhasConversas: number;
  /** Mensagens nao lidas somadas nas conversas que assumi. */
  minhasNaoLidas: number;
  /**
   * O "contador de atendimentos pendentes" da ETP13: o que exige acao de quem
   * esta olhando. Fila inteira (qualquer um pode assumir) mais o que ja e meu e
   * chegou sem resposta.
   */
  pendentes: number;
}

/**
 * Contadores das notificacoes (ETP13).
 *
 * O painel de conversas ja carrega as listas completas, mas o aviso precisa
 * funcionar em qualquer aba — inclusive no Kanban e na Agenda, onde essas listas
 * nem sao buscadas. Por isso os numeros vem de contagens proprias, baratas o
 * bastante para recarregar a cada evento de socket.
 */
@Injectable()
export class NotificacoesService {
  constructor(private readonly prisma: PrismaService) {}

  async resumo(autor: UsuarioAutenticado): Promise<ResumoDeAvisos> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);

    // "Quantas sao minhas" e "quantas nao lidas nelas" tem o mesmo `where`, entao
    // saem de um `aggregate` so: este resumo e recarregado a cada evento de
    // socket, por cada pessoa conectada, e e a consulta mais repetida do painel.
    const minhas = {
      status: StatusConversa.EM_ATENDIMENTO,
      atendenteId: autor.id,
    };

    const [naFila, sugeridasParaMim, meuResumo] = await Promise.all([
      prisma.conversa.count({
        where: { status: StatusConversa.AGUARDANDO },
      }),
      prisma.conversa.count({
        where: {
          status: StatusConversa.AGUARDANDO,
          atendenteSugeridoId: autor.id,
        },
      }),
      prisma.conversa.aggregate({
        where: minhas,
        _count: { _all: true },
        _sum: { naoLidas: true },
      }),
    ]);

    const minhasNaoLidas = meuResumo._sum.naoLidas ?? 0;

    return {
      naFila,
      sugeridasParaMim,
      minhasConversas: meuResumo._count._all,
      minhasNaoLidas,
      // Soma fila + minhas nao lidas, e nao "minhas conversas": uma conversa
      // minha ja respondida nao esta pendente de nada.
      pendentes: naFila + minhasNaoLidas,
    };
  }
}
