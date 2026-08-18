import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { FILA_QUEUE, FilaJob } from '../queue/queue.constants';
import { FilaService } from './fila.service';

/** De quanto em quanto tempo a varredura roda. */
export const INTERVALO_MANUTENCAO_MS = 60_000;

/**
 * Varredura periodica da fila (ETP8): devolve para a fila as conversas assumidas
 * ha mais de 15 minutos sem resposta.
 *
 * O job e repeatable com id fixo, entao subir varias instancias da API nao cria
 * varias varreduras — o BullMQ mantem um agendamento so.
 */
@Injectable()
@Processor(FILA_QUEUE)
export class FilaProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(FilaProcessor.name);

  constructor(
    @InjectQueue(FILA_QUEUE) private readonly queue: Queue,
    private readonly fila: FilaService,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.add(
      FilaJob.MANUTENCAO,
      {},
      {
        jobId: 'manutencao-da-fila',
        repeat: { every: INTERVALO_MANUTENCAO_MS },
        removeOnComplete: 50,
        removeOnFail: 50,
      },
    );

    this.logger.log(
      `Varredura de auto-liberacao agendada a cada ${INTERVALO_MANUTENCAO_MS / 1000}s`,
    );
  }

  async process(job: Job): Promise<{ liberadas: number }> {
    if (job.name !== FilaJob.MANUTENCAO) {
      return { liberadas: 0 };
    }

    return { liberadas: await this.fila.liberarInativas() };
  }
}
