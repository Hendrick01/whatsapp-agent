import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { AUTOMACOES_QUEUE, AutomacaoJob } from '../queue/queue.constants';
import { AutomacoesService, ResultadoDaVarredura } from './automacoes.service';

/**
 * De quanto em quanto tempo a varredura roda. Dois minutos porque a regra mais
 * apertada da ETP14 e de 10 minutos: o alerta chega com atraso maximo aceitavel
 * e o banco nao e varrido a toa.
 */
export const INTERVALO_AUTOMACOES_MS = 120_000;

/**
 * Agendador das automacoes (ETP14). Job repetivel com id fixo, entao subir mais
 * de uma instancia da API nao multiplica os disparos.
 */
@Injectable()
@Processor(AUTOMACOES_QUEUE)
export class AutomacoesProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(AutomacoesProcessor.name);

  constructor(
    @InjectQueue(AUTOMACOES_QUEUE) private readonly queue: Queue,
    private readonly automacoes: AutomacoesService,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.add(
      AutomacaoJob.VARREDURA,
      {},
      {
        jobId: 'varredura-de-automacoes',
        repeat: { every: INTERVALO_AUTOMACOES_MS },
        removeOnComplete: 50,
        removeOnFail: 50,
      },
    );

    this.logger.log(
      this.automacoes.ativas
        ? `Automacoes agendadas a cada ${INTERVALO_AUTOMACOES_MS / 1000}s`
        : 'Automacoes agendadas, mas desligadas por AUTOMACOES_ATIVAS=false',
    );
  }

  async process(job: Job): Promise<ResultadoDaVarredura | null> {
    if (job.name !== AutomacaoJob.VARREDURA) {
      return null;
    }

    return this.automacoes.executar();
  }
}
