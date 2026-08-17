import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import {
  WHATSAPP_QUEUE,
  WhatsappEventoPayload,
  WhatsappJob,
} from '../queue/queue.constants';
import { EventoWebhook, serializarEvento } from './payload';

/**
 * O BullMQ recusa `:` em id customizado, e todas as nossas chaves de dedup usam
 * `:` como separador (`msg:<wamid>`).
 */
export function jobIdDaChave(chaveDedup: string): string {
  return chaveDedup.replace(/:/g, '_');
}

export interface ResultadoEnfileiramento {
  jobId: string;
  duplicado: boolean;
}

@Injectable()
export class WhatsappQueueService {
  constructor(
    @InjectQueue(WHATSAPP_QUEUE)
    private readonly queue: Queue<WhatsappEventoPayload>,
  ) {}

  /**
   * Enfileira um evento do webhook usando a chave de dedup como id do job.
   *
   * A checagem previa serve so para responder quantos eventos eram repetidos: a
   * garantia de verdade e o proprio id customizado (o BullMQ nao cria dois jobs
   * com o mesmo id) e, atras dele, a unique de `webhook_eventos`.
   */
  async enfileirarEvento(
    clinicaId: string,
    evento: EventoWebhook,
  ): Promise<ResultadoEnfileiramento> {
    const jobId = jobIdDaChave(evento.chaveDedup);
    const existente = await this.queue.getJob(jobId);

    if (existente) {
      return { jobId, duplicado: true };
    }

    await this.queue.add(
      WhatsappJob.EVENTO,
      {
        clinicaId,
        evento: serializarEvento(evento),
        recebidoEm: new Date().toISOString(),
      },
      {
        jobId,
        // Ingestao nao pode perder mensagem de paciente por banco momentaneamente
        // fora do ar (ETP5): mais tentativas e espera maior que a fila `system`.
        attempts: 5,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    );

    return { jobId, duplicado: false };
  }

  async contagens(): Promise<Record<string, number>> {
    return this.queue.getJobCounts(
      'waiting',
      'active',
      'completed',
      'failed',
      'delayed',
    );
  }
}
