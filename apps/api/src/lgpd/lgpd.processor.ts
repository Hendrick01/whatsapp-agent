import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { LGPD_QUEUE, LgpdJob } from '../queue/queue.constants';
import { LgpdService, ResultadoDaVarreduraLgpd } from './lgpd.service';

/**
 * Uma hora. O prazo mais curto da politica e de 30 dias, entao a frequencia nao
 * precisa ser fina; o que precisa ser razoavelmente rapido e o encerramento de
 * acesso de manutencao vencido, que roda na mesma varredura — e uma hora de
 * folga em cima de uma concessao de horas e aceitavel porque o login ja recusa
 * a concessao vencida na hora (`AuthService`), independentemente da varredura.
 */
export const INTERVALO_LGPD_MS = 3_600_000;

@Injectable()
@Processor(LGPD_QUEUE)
export class LgpdProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(LgpdProcessor.name);

  constructor(
    @InjectQueue(LGPD_QUEUE) private readonly queue: Queue,
    private readonly lgpd: LgpdService,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.add(
      LgpdJob.RETENCAO,
      {},
      {
        jobId: 'varredura-de-retencao',
        repeat: { every: INTERVALO_LGPD_MS },
        removeOnComplete: 50,
        removeOnFail: 50,
      },
    );

    this.logger.log(
      `Varredura de retencao agendada a cada ${INTERVALO_LGPD_MS / 60000} min`,
    );
  }

  async process(job: Job): Promise<ResultadoDaVarreduraLgpd | null> {
    if (job.name !== LgpdJob.RETENCAO) {
      return null;
    }

    return this.lgpd.executarRetencao();
  }
}
