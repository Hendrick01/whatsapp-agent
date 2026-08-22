import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { MIDIA_QUEUE, MidiaJob, MidiaPayload } from '../queue/queue.constants';

@Injectable()
export class MidiaQueueService {
  constructor(
    @InjectQueue(MIDIA_QUEUE) private readonly queue: Queue<MidiaPayload>,
  ) {}

  /**
   * O id do job e o da mensagem: reentrega do webhook, reprocessamento manual e
   * duas chamadas simultaneas convergem para um unico download.
   */
  async enfileirar(clinicaId: string, mensagemId: string): Promise<void> {
    await this.queue.add(
      MidiaJob.BAIXAR,
      { clinicaId, mensagemId },
      {
        jobId: `midia_${mensagemId}`,
        attempts: 5,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    );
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
