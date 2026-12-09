import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RemetenteMensagem, TipoMensagem } from '@prisma/client';
import { Queue } from 'bullmq';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MidiaConfig } from '../config/configuration';
import { dentroDaPasta } from '../midia/armazenamento';
import { PrismaService } from '../prisma/prisma.service';
import {
  TRANSCRICAO_QUEUE,
  TranscricaoJob,
  TranscricaoPayload,
} from '../queue/queue.constants';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { RecursosService } from '../recursos/recursos.service';
import { TranscricaoClient } from './transcricao.client';

/** Texto guardado quando o servidor não reconhece fala nenhuma. */
export const SEM_FALA = '(sem fala reconhecida)';

/** Teto do texto guardado: um áudio de vários minutos cabe com folga. */
export const TRANSCRICAO_MAXIMA = 8000;

export type ResultadoDaTranscricao =
  { transcrita: true } | { transcrita: false; motivo: string };

/**
 * Transcrição de áudio em nota da equipe (Lote 3, item 19 do comparativo).
 *
 * O texto fica na própria mensagem do áudio, e não numa mensagem nova: o
 * painel mostra embaixo do player, e reprocessar não duplica nada. Só a
 * equipe vê; o assistente de IA recebe "[áudio]", como recebia antes.
 */
@Injectable()
export class TranscricaoService {
  private readonly logger = new Logger(TranscricaoService.name);
  private readonly pasta: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly cliente: TranscricaoClient,
    private readonly recursos: RecursosService,
    private readonly realtime: RealtimeGateway,
    @InjectQueue(TRANSCRICAO_QUEUE)
    private readonly queue: Queue<TranscricaoPayload>,
    config: ConfigService,
  ) {
    this.pasta = config.getOrThrow<MidiaConfig>('midia').pasta;
  }

  /**
   * Chamado quando a mídia termina de baixar. Enfileira só áudio de paciente,
   * com a chave da clínica ligada e um servidor configurado. Falha aqui vira
   * log: o áudio já está guardado e continua tocando no painel.
   */
  async aoBaixar(clinicaId: string, mensagemId: string): Promise<boolean> {
    try {
      if (
        !this.cliente.configurado ||
        !(await this.recursos.ligado(clinicaId, 'transcricaoDeAudio'))
      ) {
        return false;
      }

      const mensagem = await this.prisma
        .paraClinica(clinicaId)
        .mensagem.findUnique({
          where: { id: mensagemId },
          select: { tipo: true, remetente: true },
        });

      if (
        mensagem?.tipo !== TipoMensagem.AUDIO ||
        mensagem.remetente !== RemetenteMensagem.CLIENTE
      ) {
        return false;
      }

      await this.queue.add(
        TranscricaoJob.TRANSCREVER,
        { clinicaId, mensagemId },
        {
          jobId: `transcricao_${mensagemId}`,
          attempts: 3,
          backoff: { type: 'exponential', delay: 10000 },
          removeOnComplete: 1000,
          removeOnFail: 5000,
        },
      );

      return true;
    } catch (erro) {
      this.logger.error(
        `Nao foi possivel enfileirar a transcricao da mensagem ${mensagemId}: ${
          erro instanceof Error ? erro.message : String(erro)
        }`,
      );
      return false;
    }
  }

  /** O job da fila. Erro do servidor de transcrição sobe e a fila repete. */
  async transcrever(
    clinicaId: string,
    mensagemId: string,
  ): Promise<ResultadoDaTranscricao> {
    // A chave pode ter sido desligada entre o download e agora.
    if (
      !this.cliente.configurado ||
      !(await this.recursos.ligado(clinicaId, 'transcricaoDeAudio'))
    ) {
      return { transcrita: false, motivo: 'Transcrição desligada' };
    }

    const prisma = this.prisma.paraClinica(clinicaId);
    const mensagem = await prisma.mensagem.findUnique({
      where: { id: mensagemId },
      select: {
        conversaId: true,
        tipo: true,
        arquivoUrl: true,
        arquivoMime: true,
        transcricao: true,
      },
    });

    if (!mensagem || mensagem.tipo !== TipoMensagem.AUDIO) {
      return { transcrita: false, motivo: 'Mensagem sem áudio' };
    }

    if (mensagem.transcricao !== null) {
      return { transcrita: false, motivo: 'Já transcrita' };
    }

    // Anonimizada entre o download e agora: o arquivo saiu do disco.
    if (!mensagem.arquivoUrl) {
      return { transcrita: false, motivo: 'Arquivo não disponível' };
    }

    if (!dentroDaPasta(this.pasta, mensagem.arquivoUrl)) {
      this.logger.error(
        `Caminho de midia fora da pasta na mensagem ${mensagemId}: ${mensagem.arquivoUrl}`,
      );
      return { transcrita: false, motivo: 'Arquivo não disponível' };
    }

    const audio = await readFile(join(this.pasta, mensagem.arquivoUrl));
    const texto = (
      await this.cliente.transcrever(audio, mensagem.arquivoMime ?? 'audio/ogg')
    )
      .trim()
      .slice(0, TRANSCRICAO_MAXIMA);

    // `transcricao: null` no filtro: dois jobs juntos gravam uma vez só.
    const { count } = await prisma.mensagem.updateMany({
      where: { id: mensagemId, transcricao: null },
      data: { transcricao: texto || SEM_FALA },
    });

    if (count === 0) return { transcrita: false, motivo: 'Já transcrita' };

    this.realtime.broadcastParaClinica(clinicaId, 'atendimento:transcricao', {
      conversaId: mensagem.conversaId,
      mensagemId,
    });

    return { transcrita: true };
  }
}
