import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Prisma, TipoEventoWebhook } from '@prisma/client';
import { Job } from 'bullmq';
import { EntradaService } from '../atendimento/entrada.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  WHATSAPP_QUEUE,
  WhatsappEventoPayload,
} from '../queue/queue.constants';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { TemplatesService } from '../templates/templates.service';
import {
  CobrancaMeta,
  EventoMensagemRecebida,
  EventoWebhookSerializado,
  statusSubstituiveis,
} from './payload';
import { mascararTelefone } from '../logs/mascarar';

export interface ResultadoProcessamento {
  duplicado: boolean;
  eventoId?: string;
  /** Mensagens cujo status de entrega foi atualizado. */
  mensagensAtualizadas?: number;
  /** Conversa que recebeu a mensagem, quando houve identificacao (Fase 5). */
  conversaId?: string;
  /** Mensagem ja gravada cuja identificacao falhou antes e foi retomada. */
  retomado?: boolean;
}

/**
 * Worker da ingestao do webhook (ETP5).
 *
 * Responsabilidades:
 *   - grava o evento cru, de forma idempotente (`chave_dedup` unica);
 *   - aplica callbacks de entrega/leitura nas mensagens que nos enviamos;
 *   - aplica notificacoes de status e categoria de template (Lote 1);
 *   - entrega mensagem recebida para o IdentificacaoService (Fase 5), que cria
 *     cliente, conversa e mensagem e marca o evento como processado;
 *   - avisa o painel pelo socket da clinica.
 *
 * Se a identificacao falhar, o motivo fica em `webhook_eventos.erro` e o evento
 * segue pendente: o job e refeito pelo BullMQ e, esgotadas as tentativas, o
 * script `reprocessa:pendentes` retoma de onde parou.
 */
@Processor(WHATSAPP_QUEUE)
export class WhatsappProcessor extends WorkerHost {
  private readonly logger = new Logger(WhatsappProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly entrada: EntradaService,
    private readonly templates: TemplatesService,
  ) {
    super();
  }

  async process(
    job: Job<WhatsappEventoPayload>,
  ): Promise<ResultadoProcessamento> {
    const { clinicaId, evento, recebidoEm } = job.data;
    const prisma = this.prisma.paraClinica(clinicaId);

    const jaGravado = await prisma.webhookEvento.findUnique({
      where: { chaveDedup: evento.chaveDedup },
      select: { id: true, processadoEm: true },
    });

    // Mensagem gravada numa tentativa anterior cuja identificacao falhou (o
    // banco caiu no meio, por exemplo): esta tentativa do BullMQ retoma dela.
    // Antes do Lote 2 ela era tratada como duplicata, as tentativas restantes
    // passavam em branco e so o `reprocessa:pendentes` manual a recuperava.
    // Identificar de novo e seguro: a mensagem e unica pelo wamid.
    if (
      jaGravado &&
      !jaGravado.processadoEm &&
      evento.tipo === 'MENSAGEM_RECEBIDA'
    ) {
      this.logger.log(
        `Evento ${evento.chaveDedup} ficou pendente — retomando a identificacao`,
      );

      return {
        duplicado: false,
        eventoId: jaGravado.id,
        conversaId: await this.identificar(clinicaId, evento, jaGravado.id),
        retomado: true,
      };
    }

    if (jaGravado) {
      this.logger.log(`Evento ${evento.chaveDedup} ja processado — ignorado`);
      return { duplicado: true, eventoId: jaGravado.id };
    }

    // O efeito no dominio vem antes do registro do evento: ele e idempotente
    // (status nunca regride), enquanto a ordem inversa deixaria o efeito de fora
    // se o processo caisse entre as duas escritas.
    const mensagensAtualizadas =
      evento.tipo === 'STATUS_MENSAGEM'
        ? await this.aplicarStatus(prisma, evento)
        : undefined;

    // Mesma ordem para template: a aplicacao e idempotente (reaplicar a mesma
    // notificacao grava os mesmos valores).
    const efeitoNoTemplate =
      evento.tipo === 'TEMPLATE'
        ? await this.templates.aplicarEventoDaMeta(clinicaId, evento)
        : undefined;

    // Status e notificacoes avulsas terminam na ingestao; mensagem recebida so e
    // concluida pela identificacao do lead, logo abaixo.
    const concluido = evento.tipo !== 'MENSAGEM_RECEBIDA';

    try {
      const registro = await prisma.webhookEvento.create({
        data: {
          clinicaId,
          tipo: evento.tipo as TipoEventoWebhook,
          chaveDedup: evento.chaveDedup,
          waMessageId: 'waMessageId' in evento ? evento.waMessageId : null,
          telefone: 'telefone' in evento ? (evento.telefone ?? null) : null,
          payload: evento.payload as Prisma.InputJsonValue,
          recebidoEm: new Date(recebidoEm),
          processadoEm: concluido ? new Date() : null,
        },
        select: { id: true },
      });

      this.notificar(clinicaId, registro.id, evento, mensagensAtualizadas);

      if (evento.tipo === 'TEMPLATE' && efeitoNoTemplate?.atualizados) {
        this.realtime.broadcastParaClinica(clinicaId, 'templates:meta', {
          eventoId: registro.id,
          nome: evento.nomeTemplate,
          idioma: evento.idioma,
          status: efeitoNoTemplate.mudanca?.status,
          categoria: efeitoNoTemplate.mudanca?.categoria,
          motivo: efeitoNoTemplate.mudanca?.motivo,
          alerta: efeitoNoTemplate.mudanca?.alerta ?? false,
        });
      }

      const conversaId =
        evento.tipo === 'MENSAGEM_RECEBIDA'
          ? await this.identificar(clinicaId, evento, registro.id)
          : undefined;

      return {
        duplicado: false,
        eventoId: registro.id,
        mensagensAtualizadas,
        conversaId,
      };
    } catch (erro) {
      // Duas entregas simultaneas do mesmo evento: a unique decide quem grava.
      if (
        erro instanceof Prisma.PrismaClientKnownRequestError &&
        erro.code === 'P2002'
      ) {
        this.logger.log(
          `Evento ${evento.chaveDedup} gravado em paralelo — ignorado`,
        );
        return { duplicado: true };
      }

      throw erro;
    }
  }

  /**
   * Entrega a mensagem ao dominio (identificacao + triagem). O erro e registrado
   * no evento antes de subir: assim o motivo fica visivel no banco mesmo depois de
   * o job estourar as tentativas, e o reprocessamento sabe o que retomar.
   */
  private async identificar(
    clinicaId: string,
    evento: Extract<EventoWebhookSerializado, { tipo: 'MENSAGEM_RECEBIDA' }>,
    eventoId: string,
  ): Promise<string | undefined> {
    const comData: EventoMensagemRecebida = {
      ...evento,
      enviadaEm: new Date(evento.enviadaEm),
    };

    try {
      const { identificacao } = await this.entrada.processarMensagem(
        clinicaId,
        comData,
        eventoId,
      );

      return identificacao.conversaId;
    } catch (erro) {
      const motivo = erro instanceof Error ? erro.message : String(erro);

      this.logger.error(
        `Processamento da mensagem ${evento.waMessageId} falhou: ${motivo}`,
      );

      await this.prisma
        .paraClinica(clinicaId)
        .webhookEvento.update({
          where: { id: eventoId },
          data: { erro: motivo.slice(0, 500) },
        })
        .catch(() => undefined);

      throw erro;
    }
  }

  /**
   * Leva o status de entrega adiante sem nunca regredir: a Meta nao garante
   * ordem, e um "sent" atrasado nao pode desmarcar uma mensagem ja lida.
   */
  private async aplicarStatus(
    prisma: ReturnType<PrismaService['paraClinica']>,
    evento: Extract<EventoWebhookSerializado, { tipo: 'STATUS_MENSAGEM' }>,
  ): Promise<number> {
    const { count } = await prisma.mensagem.updateMany({
      where: {
        waMessageId: evento.waMessageId,
        statusEntrega: { in: statusSubstituiveis(evento.status) },
      },
      data: {
        statusEntrega: evento.status,
        ...(evento.erro ? { erro: evento.erro } : {}),
      },
    });

    if (count === 0) {
      // Normal enquanto nao enviamos nada por aqui, e tambem quando o status
      // chega fora de ordem. Fica no log para nao virar misterio depois.
      this.logger.debug(
        `Status ${evento.status} para ${evento.waMessageId} nao alterou nenhuma mensagem`,
      );
    }

    if (evento.cobranca) {
      await this.aplicarCobranca(prisma, evento.waMessageId, evento.cobranca);
    }

    return count;
  }

  /**
   * Guarda se a Meta cobra a mensagem e em qual categoria (Lote 1), base do
   * custo por clinica.
   *
   * Separado do status de proposito: o `pricing` vem em mais de um callback
   * (enviada, entregue) e precisa ser gravado mesmo quando o status chega fora
   * de ordem e nao muda nada. Grava so a primeira vez; os seguintes repetem a
   * mesma informacao.
   */
  private async aplicarCobranca(
    prisma: ReturnType<PrismaService['paraClinica']>,
    waMessageId: string,
    cobranca: CobrancaMeta,
  ): Promise<void> {
    await prisma.mensagem.updateMany({
      where: { waMessageId, cobrancaCategoria: null },
      data: {
        cobrancaCategoria: cobranca.categoria,
        cobrada: cobranca.cobrada,
      },
    });
  }

  private notificar(
    clinicaId: string,
    eventoId: string,
    evento: EventoWebhookSerializado,
    mensagensAtualizadas: number | undefined,
  ): void {
    if (evento.tipo === 'MENSAGEM_RECEBIDA') {
      this.logger.log(
        `Mensagem ${evento.tipoMensagem} de ${mascararTelefone(
          evento.telefone,
        )} registrada (evento ${eventoId})`,
      );

      this.realtime.broadcastParaClinica(clinicaId, 'whatsapp:mensagem-recebida', {
        eventoId,
        waMessageId: evento.waMessageId,
        telefone: evento.telefone,
        nomePerfil: evento.nomePerfil,
        tipoMensagem: evento.tipoMensagem,
        texto: evento.texto,
        temMidia: Boolean(evento.midia),
        enviadaEm: evento.enviadaEm,
      });
      return;
    }

    if (evento.tipo === 'STATUS_MENSAGEM') {
      this.realtime.broadcastParaClinica(clinicaId, 'whatsapp:status-mensagem', {
        eventoId,
        waMessageId: evento.waMessageId,
        status: evento.status,
        erro: evento.erro,
        mensagensAtualizadas,
      });
      return;
    }

    this.logger.log(`Notificacao "${evento.campo}" registrada (evento ${eventoId})`);
  }
}
