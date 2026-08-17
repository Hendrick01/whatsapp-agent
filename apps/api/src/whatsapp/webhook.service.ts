import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CorpoWebhookMeta, extrairEventos } from './payload';
import { WhatsappQueueService } from './whatsapp-queue.service';

export interface ResultadoIngestao {
  /** Eventos que entraram na fila agora. */
  enfileirados: number;
  /** Reenvios da Meta que a dedup absorveu. */
  duplicados: number;
  /** Eventos sem clinica correspondente (ver `resolverClinica`). */
  ignorados: number;
}

/**
 * Ingestao do webhook (ETP5): recebe o corpo ja verificado, descobre de qual
 * clinica e cada evento e entrega para a fila.
 *
 * O trabalho pesado nao acontece aqui: a Meta espera 200 rapido e reenvia o
 * webhook se demorarmos, o que multiplicaria mensagens. Por isso o handler so
 * enfileira, e o worker processa com retry.
 */
@Injectable()
export class WebhookService {
  private readonly logger = new Logger(WebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly fila: WhatsappQueueService,
  ) {}

  async ingerir(corpo: CorpoWebhookMeta): Promise<ResultadoIngestao> {
    const eventos = extrairEventos(corpo);
    const resultado: ResultadoIngestao = {
      enfileirados: 0,
      duplicados: 0,
      ignorados: 0,
    };

    for (const evento of eventos) {
      const clinicaId = await this.resolverClinica(evento.phoneNumberId);

      if (!clinicaId) {
        resultado.ignorados += 1;
        continue;
      }

      const { duplicado } = await this.fila.enfileirarEvento(clinicaId, evento);

      if (duplicado) {
        resultado.duplicados += 1;
      } else {
        resultado.enfileirados += 1;
      }
    }

    this.logger.log(
      `Webhook: ${resultado.enfileirados} enfileirado(s), ${resultado.duplicados} duplicado(s), ${resultado.ignorados} ignorado(s)`,
    );

    return resultado;
  }

  /**
   * Qual clinica atende o numero que recebeu a mensagem.
   *
   * A resolucao e estrita de proposito: evento de numero desconhecido ou de
   * clinica inativa e registrado no log e descartado, sem 500 — reprocessar nao
   * mudaria nada e devolver erro faria a Meta reenviar em loop.
   */
  private async resolverClinica(
    phoneNumberId: string | undefined,
  ): Promise<string | null> {
    if (!phoneNumberId) {
      this.logger.warn('Evento sem metadata.phone_number_id: descartado');
      return null;
    }

    const clinica = await this.prisma.clinica.findUnique({
      where: { metaPhoneNumberId: phoneNumberId },
      select: { id: true, ativa: true, nome: true },
    });

    if (!clinica) {
      this.logger.warn(
        `Nenhuma clinica cadastrada para o phone_number_id ${phoneNumberId}: evento descartado`,
      );
      return null;
    }

    if (!clinica.ativa) {
      this.logger.warn(
        `Clinica ${clinica.nome} esta inativa: evento descartado`,
      );
      return null;
    }

    return clinica.id;
  }
}
