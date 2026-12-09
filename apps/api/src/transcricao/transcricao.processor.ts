import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import {
  TRANSCRICAO_QUEUE,
  TranscricaoPayload,
} from '../queue/queue.constants';
import {
  ResultadoDaTranscricao,
  TranscricaoService,
} from './transcricao.service';

/** Worker da transcricao de audio (Lote 3). Um job por audio de paciente. */
@Processor(TRANSCRICAO_QUEUE)
export class TranscricaoProcessor extends WorkerHost {
  private readonly logger = new Logger(TranscricaoProcessor.name);

  constructor(private readonly transcricao: TranscricaoService) {
    super();
  }

  async process(job: Job<TranscricaoPayload>): Promise<ResultadoDaTranscricao> {
    const { clinicaId, mensagemId } = job.data;
    const resultado = await this.transcricao.transcrever(clinicaId, mensagemId);

    this.logger.log(
      resultado.transcrita
        ? `Audio da mensagem ${mensagemId} transcrito`
        : `Audio da mensagem ${mensagemId} sem transcricao: ${resultado.motivo}`,
    );

    return resultado;
  }
}
