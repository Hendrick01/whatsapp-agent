import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { SYSTEM_QUEUE, SystemJob, SystemPingPayload } from './queue.constants';

@Injectable()
export class SystemQueueService {
  constructor(
    @InjectQueue(SYSTEM_QUEUE) private readonly queue: Queue<SystemPingPayload>,
  ) {}

  async enfileirarPing(origem: string): Promise<string> {
    const job = await this.queue.add(
      SystemJob.PING,
      { origem, enviadoEm: new Date().toISOString() },
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    );

    return String(job.id);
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
