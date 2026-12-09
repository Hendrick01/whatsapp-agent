import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { ASSISTENTE_QUEUE, AssistentePayload } from '../queue/queue.constants';
import { AssistenteService, ResultadoDaSugestao } from './assistente.service';

/** Worker do assistente de IA (Lote 3). Um job por mensagem do paciente. */
@Processor(ASSISTENTE_QUEUE)
export class AssistenteProcessor extends WorkerHost {
  private readonly logger = new Logger(AssistenteProcessor.name);

  constructor(private readonly assistente: AssistenteService) {
    super();
  }

  async process(job: Job<AssistentePayload>): Promise<ResultadoDaSugestao> {
    const { clinicaId, conversaId, mensagemId } = job.data;
    const resultado = await this.assistente.sugerir(
      clinicaId,
      conversaId,
      mensagemId,
    );

    this.logger.log(
      resultado.feita
        ? `Sugestao ${resultado.sugestaoId} na conversa ${conversaId}${
            resultado.enviadaSozinha ? ' (enviada sozinha)' : ''
          }`
        : `Sem sugestao para a mensagem ${mensagemId}: ${resultado.motivo}`,
    );

    return resultado;
  }
}
