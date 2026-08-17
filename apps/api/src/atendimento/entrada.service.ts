import { Injectable, Logger } from '@nestjs/common';
import { StatusConversa } from '@prisma/client';
import { EventoMensagemRecebida } from '../whatsapp/payload';
import {
  IdentificacaoService,
  ResultadoIdentificacao,
} from './identificacao.service';
import { ResultadoTriagem, TriagemService } from './triagem.service';

export interface ResultadoEntrada {
  identificacao: ResultadoIdentificacao;
  triagem?: ResultadoTriagem;
}

/**
 * Porta de entrada de uma mensagem recebida: identifica o lead (Fase 5) e, se a
 * conversa estiver com o bot, roda a triagem (Fase 6).
 *
 * Existe para que o worker do webhook e o script de reprocessamento sigam
 * exatamente o mesmo caminho — duas chamadas soltas em dois lugares seriam duas
 * versoes do fluxo esperando para divergir.
 */
@Injectable()
export class EntradaService {
  private readonly logger = new Logger(EntradaService.name);

  constructor(
    private readonly identificacao: IdentificacaoService,
    private readonly triagem: TriagemService,
  ) {}

  async processarMensagem(
    clinicaId: string,
    evento: EventoMensagemRecebida,
    eventoId?: string,
  ): Promise<ResultadoEntrada> {
    const identificacao = await this.identificacao.processarMensagem(
      clinicaId,
      evento,
      eventoId,
    );

    // Reentrega da Meta nao deve fazer o bot responder de novo.
    if (identificacao.duplicada) {
      return { identificacao };
    }

    // Conversa que ja esta com um atendente (ou encerrada) nao passa pelo bot.
    if (identificacao.statusConversa !== StatusConversa.BOT) {
      return { identificacao };
    }

    const triagem = await this.triagem.processar(
      clinicaId,
      identificacao.conversaId,
      evento,
    );

    this.logger.log(
      `Triagem da conversa ${identificacao.conversaId}: ${triagem.acao}`,
    );

    return { identificacao, triagem };
  }
}
