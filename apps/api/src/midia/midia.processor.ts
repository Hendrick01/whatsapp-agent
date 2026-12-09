import { Processor, WorkerHost } from '@nestjs/bullmq';
import { HttpException, Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { MIDIA_QUEUE, MidiaPayload } from '../queue/queue.constants';
import { TranscricaoService } from '../transcricao/transcricao.service';
import { MidiaService } from './midia.service';

/**
 * Worker do download de midia (Fase 15).
 *
 * Fila propria, e nao a de ingestao: baixar um video de 16 MB dentro do worker
 * do webhook seguraria a fila que precisa estar sempre livre para a proxima
 * mensagem de paciente.
 *
 * Falha 4xx da Meta (tipo recusado, arquivo grande demais) **nao e repetida**:
 * tentar de novo daria o mesmo resultado e so encheria a fila de falhas. O que
 * repete e o resto — rede, disco, Meta fora do ar.
 */
@Processor(MIDIA_QUEUE)
export class MidiaProcessor extends WorkerHost {
  private readonly logger = new Logger(MidiaProcessor.name);

  constructor(
    private readonly midia: MidiaService,
    private readonly transcricao: TranscricaoService,
  ) {
    super();
  }

  async process(job: Job<MidiaPayload>): Promise<{ baixada: boolean }> {
    const { clinicaId, mensagemId } = job.data;

    try {
      const resultado = await this.midia.baixarEArmazenar(
        clinicaId,
        mensagemId,
      );

      if (!resultado.baixada) {
        this.logger.log(
          `Midia da mensagem ${mensagemId} ignorada: ${resultado.motivo}`,
        );
      } else {
        // Audio de paciente com a chave ligada vai para a transcricao (Lote 3).
        await this.transcricao.aoBaixar(clinicaId, mensagemId);
      }

      return { baixada: resultado.baixada };
    } catch (erro) {
      if (erro instanceof HttpException && erro.getStatus() < 500) {
        this.logger.warn(
          `Midia da mensagem ${mensagemId} recusada em definitivo: ${erro.message}`,
        );
        return { baixada: false };
      }

      throw erro;
    }
  }
}
