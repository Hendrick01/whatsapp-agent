import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CorpoWebhookMeta, EventoWebhook, extrairEventos } from './payload';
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
      const destinos = await this.destinosDoEvento(evento);

      if (destinos.length === 0) {
        resultado.ignorados += 1;
        continue;
      }

      for (const destino of destinos) {
        const { duplicado } = await this.fila.enfileirarEvento(
          destino.clinicaId,
          destino.evento,
        );

        if (duplicado) {
          resultado.duplicados += 1;
        } else {
          resultado.enfileirados += 1;
        }
      }
    }

    this.logger.log(
      `Webhook: ${resultado.enfileirados} enfileirado(s), ${resultado.duplicados} duplicado(s), ${resultado.ignorados} ignorado(s)`,
    );

    return resultado;
  }

  /**
   * Para quais clinicas o evento vai.
   *
   * Mensagem e status sao de um numero, e o numero e de uma clinica so: a
   * resolucao e pelo `phone_number_id`, sem alternativa. Notificacao de template
   * e de conta e da WABA inteira e chega sem numero nenhum; antes do Lote 1 ela
   * era descartada aqui, e por isso a aprovacao de template nunca chegava ao
   * banco. Agora ela vai para cada clinica ativa daquela WABA, com a clinica na
   * chave de dedup, porque a chave e unica no banco inteiro.
   */
  private async destinosDoEvento(
    evento: EventoWebhook,
  ): Promise<{ clinicaId: string; evento: EventoWebhook }[]> {
    const daWaba =
      (evento.tipo === 'TEMPLATE' || evento.tipo === 'OUTRO') &&
      !evento.phoneNumberId;

    if (!daWaba) {
      const clinicaId = await this.resolverClinica(evento.phoneNumberId);

      return clinicaId ? [{ clinicaId, evento }] : [];
    }

    if (!evento.wabaId) {
      this.logger.warn('Notificacao sem numero e sem WABA: descartada');
      return [];
    }

    const clinicas = await this.prisma.clinica.findMany({
      where: { metaWabaId: evento.wabaId, ativa: true },
      select: { id: true },
    });

    if (clinicas.length === 0) {
      this.logger.warn(
        `Nenhuma clinica ativa com a WABA ${evento.wabaId}: notificacao descartada`,
      );
    }

    return clinicas.map(({ id }) => ({
      clinicaId: id,
      evento: { ...evento, chaveDedup: `${evento.chaveDedup}:${id}` },
    }));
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
