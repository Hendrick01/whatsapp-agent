import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Prisma, TipoEventoWebhook } from '@prisma/client';
import { Job } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import {
  WHATSAPP_QUEUE,
  WhatsappEventoPayload,
} from '../queue/queue.constants';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { EventoWebhookSerializado, statusSubstituiveis } from './payload';

export interface ResultadoProcessamento {
  duplicado: boolean;
  eventoId?: string;
  /** Mensagens cujo status de entrega foi atualizado. */
  mensagensAtualizadas?: number;
}

/**
 * Worker da ingestao do webhook (ETP5).
 *
 * O que esta fase conclui:
 *   - grava o evento cru, de forma idempotente (`chave_dedup` unica);
 *   - aplica callbacks de entrega/leitura nas mensagens que nos enviamos;
 *   - avisa o painel pelo socket da clinica.
 *
 * Mensagem recebida fica gravada com `processado_em` nulo de proposito: virar
 * cliente + conversa + mensagem depende da identificacao do lead e da atribuicao
 * de origem, que sao a Fase 5 (ETP5/ETP10). A fila de eventos pendentes e
 * justamente por onde ela vai comecar.
 */
@Processor(WHATSAPP_QUEUE)
export class WhatsappProcessor extends WorkerHost {
  private readonly logger = new Logger(WhatsappProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
  ) {
    super();
  }

  async process(
    job: Job<WhatsappEventoPayload>,
  ): Promise<ResultadoProcessamento> {
    const { clinicaId, evento, recebidoEm } = job.data;
    const prisma = this.prisma.paraClinica(clinicaId);

    const jaGravado = await prisma.webhookEvento.findUnique({
      where: { chaveDedup: evento.chaveDedup },
      select: { id: true },
    });

    if (jaGravado) {
      this.logger.log(`Evento ${evento.chaveDedup} ja processado — ignorado`);
      return { duplicado: true, eventoId: jaGravado.id };
    }

    // O efeito no dominio vem antes do registro do evento: ele e idempotente
    // (status nunca regride), enquanto a ordem inversa deixaria o efeito de fora
    // se o processo caisse entre as duas escritas.
    const mensagensAtualizadas =
      evento.tipo === 'STATUS_MENSAGEM'
        ? await this.aplicarStatus(prisma, evento)
        : undefined;

    // Status e notificacoes avulsas terminam aqui; mensagem recebida segue
    // pendente para a Fase 5.
    const concluido = evento.tipo !== 'MENSAGEM_RECEBIDA';

    try {
      const registro = await prisma.webhookEvento.create({
        data: {
          clinicaId,
          tipo: evento.tipo as TipoEventoWebhook,
          chaveDedup: evento.chaveDedup,
          waMessageId: 'waMessageId' in evento ? evento.waMessageId : null,
          telefone: 'telefone' in evento ? (evento.telefone ?? null) : null,
          payload: evento.payload as Prisma.InputJsonValue,
          recebidoEm: new Date(recebidoEm),
          processadoEm: concluido ? new Date() : null,
        },
        select: { id: true },
      });

      this.notificar(clinicaId, registro.id, evento, mensagensAtualizadas);

      return { duplicado: false, eventoId: registro.id, mensagensAtualizadas };
    } catch (erro) {
      // Duas entregas simultaneas do mesmo evento: a unique decide quem grava.
      if (
        erro instanceof Prisma.PrismaClientKnownRequestError &&
        erro.code === 'P2002'
      ) {
        this.logger.log(
          `Evento ${evento.chaveDedup} gravado em paralelo — ignorado`,
        );
        return { duplicado: true };
      }

      throw erro;
    }
  }

  /**
   * Leva o status de entrega adiante sem nunca regredir: a Meta nao garante
   * ordem, e um "sent" atrasado nao pode desmarcar uma mensagem ja lida.
   */
  private async aplicarStatus(
    prisma: ReturnType<PrismaService['paraClinica']>,
    evento: Extract<EventoWebhookSerializado, { tipo: 'STATUS_MENSAGEM' }>,
  ): Promise<number> {
    const { count } = await prisma.mensagem.updateMany({
      where: {
        waMessageId: evento.waMessageId,
        statusEntrega: { in: statusSubstituiveis(evento.status) },
      },
      data: {
        statusEntrega: evento.status,
        ...(evento.erro ? { erro: evento.erro } : {}),
      },
    });

    if (count === 0) {
      // Normal enquanto nao enviamos nada por aqui, e tambem quando o status
      // chega fora de ordem. Fica no log para nao virar misterio depois.
      this.logger.debug(
        `Status ${evento.status} para ${evento.waMessageId} nao alterou nenhuma mensagem`,
      );
    }

    return count;
  }

  private notificar(
    clinicaId: string,
    eventoId: string,
    evento: EventoWebhookSerializado,
    mensagensAtualizadas: number | undefined,
  ): void {
    if (evento.tipo === 'MENSAGEM_RECEBIDA') {
      this.logger.log(
        `Mensagem ${evento.tipoMensagem} de ${evento.telefone} registrada (evento ${eventoId})`,
      );

      this.realtime.broadcastParaClinica(clinicaId, 'whatsapp:mensagem-recebida', {
        eventoId,
        waMessageId: evento.waMessageId,
        telefone: evento.telefone,
        nomePerfil: evento.nomePerfil,
        tipoMensagem: evento.tipoMensagem,
        texto: evento.texto,
        temMidia: Boolean(evento.midia),
        enviadaEm: evento.enviadaEm,
      });
      return;
    }

    if (evento.tipo === 'STATUS_MENSAGEM') {
      this.realtime.broadcastParaClinica(clinicaId, 'whatsapp:status-mensagem', {
        eventoId,
        waMessageId: evento.waMessageId,
        status: evento.status,
        erro: evento.erro,
        mensagensAtualizadas,
      });
      return;
    }

    this.logger.log(`Notificacao "${evento.campo}" registrada (evento ${eventoId})`);
  }
}
