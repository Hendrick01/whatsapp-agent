import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import {
  ASSISTENTE_QUEUE,
  AssistenteJob,
  AssistentePayload,
} from '../queue/queue.constants';
import { AssistenteService } from './assistente.service';

/**
 * Espera antes de chamar o modelo. Paciente costuma mandar "oi", "tudo bem?"
 * e a pergunta em seguida: o job das duas primeiras acha uma mensagem mais
 * nova e para, e o modelo e chamado uma vez so.
 */
export const ESPERA_ANTES_DE_SUGERIR_MS = 8000;

@Injectable()
export class AssistenteFilaService {
  private readonly logger = new Logger(AssistenteFilaService.name);

  constructor(
    @InjectQueue(ASSISTENTE_QUEUE)
    private readonly queue: Queue<AssistentePayload>,
    private readonly assistente: AssistenteService,
  ) {}

  /**
   * Enfileira so com o assistente ligado na clinica e um modelo no servidor.
   * Falha aqui vira log: a mensagem do paciente ja foi gravada e a fila de
   * atendimento segue igual sem a sugestao.
   */
  async enfileirarSeLigado(payload: AssistentePayload): Promise<boolean> {
    try {
      if (!(await this.assistente.ativo(payload.clinicaId))) return false;

      await this.queue.add(AssistenteJob.SUGERIR, payload, {
        jobId: `assistente_${payload.mensagemId}`,
        delay: ESPERA_ANTES_DE_SUGERIR_MS,
        attempts: 2,
        backoff: { type: 'fixed', delay: 5000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      });

      return true;
    } catch (erro) {
      this.logger.error(
        `Nao foi possivel enfileirar o assistente para a mensagem ${payload.mensagemId}: ${
          erro instanceof Error ? erro.message : String(erro)
        }`,
      );
      return false;
    }
  }
}
