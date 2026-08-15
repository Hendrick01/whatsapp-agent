import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { SYSTEM_QUEUE, SystemPingPayload } from './queue.constants';

@Processor(SYSTEM_QUEUE)
export class SystemProcessor extends WorkerHost {
  private readonly logger = new Logger(SystemProcessor.name);

  constructor(private readonly realtime: RealtimeGateway) {
    super();
  }

  async process(
    job: Job<SystemPingPayload>,
  ): Promise<{ processadoEm: string }> {
    const processadoEm = new Date().toISOString();

    this.logger.log(
      `Job ${job.name}#${job.id} processado (origem: ${job.data.origem})`,
    );

    this.realtime.broadcast('system:queue-processed', {
      jobId: job.id,
      origem: job.data.origem,
      enviadoEm: job.data.enviadoEm,
      processadoEm,
    });

    return { processadoEm };
  }
}
