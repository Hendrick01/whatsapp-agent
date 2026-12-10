import { Injectable, Logger } from '@nestjs/common';
import { StatusConversa, TipoMensagem } from '@prisma/client';
import { AssistenteFilaService } from '../assistente/assistente-fila.service';
import { primeiroNomeDoAtendente } from '../conversas/assinatura';
import { FilaService } from '../fila/fila.service';
import { MidiaQueueService } from '../midia/midia-queue.service';
import { RecursosService } from '../recursos/recursos.service';
import { textoDoBot } from '../roteiro/roteiro';
import { RoteiroService } from '../roteiro/roteiro.service';
import { EnvioService } from '../whatsapp/envio.service';
import { EventoMensagemRecebida } from '../whatsapp/payload';
import {
  IdentificacaoService,
  ResultadoIdentificacao,
} from './identificacao.service';
import { ResultadoTriagem, TriagemService } from './triagem.service';

export interface ResultadoEntrada {
  identificacao: ResultadoIdentificacao;
  triagem?: ResultadoTriagem;
  /** Empresa lado a lado com a plataforma anterior: so guardou (Lote 10). */
  ladoALado?: boolean;
}

/**
 * Porta de entrada de uma mensagem recebida: identifica o lead (Fase 5) e, se a
 * conversa estiver com o bot, roda a triagem (Fase 6).
 *
 * Existe para que o worker do webhook e o script de reprocessamento sigam
 * exatamente o mesmo caminho — duas chamadas soltas em dois lugares seriam duas
 * versoes do fluxo esperando para divergir.
 *
 * Tambem e o unico ponto que sabe quando uma conversa entrou na fila, e por isso
 * o que dispara a distribuicao automatica da ETP9 — deixando triagem e
 * identificacao sem dependencia da fila.
 */
@Injectable()
export class EntradaService {
  private readonly logger = new Logger(EntradaService.name);

  constructor(
    private readonly identificacao: IdentificacaoService,
    private readonly triagem: TriagemService,
    private readonly fila: FilaService,
    private readonly midia: MidiaQueueService,
    private readonly envio: EnvioService,
    private readonly roteiro: RoteiroService,
    private readonly assistente: AssistenteFilaService,
    private readonly recursos: RecursosService,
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

    // Midia vai para a fila (Fase 15) e nao e baixada aqui: o webhook precisa
    // responder rapido, e a Meta reenvia o que demora. Falhar no download nao
    // pode impedir a triagem de rodar, entao o erro so vira log.
    if (evento.midia?.id && identificacao.mensagemId) {
      const mensagemId = identificacao.mensagemId;

      try {
        await this.midia.enfileirar(clinicaId, mensagemId);
      } catch (erro) {
        this.logger.error(
          `Nao foi possivel enfileirar a midia da mensagem ${mensagemId}: ${
            erro instanceof Error ? erro.message : String(erro)
          }`,
        );
      }
    }

    // Lado a lado com a plataforma anterior (Lote 10): a mensagem fica
    // guardada e aparece no painel, mas quem responde ainda e a outra. Nada
    // de bot, aviso, sugestao de atendente ou IA; a conversa fica onde a
    // identificacao a pos, e o bot so pega quando o lado a lado acabar.
    if (await this.recursos.ladoALado(clinicaId)) {
      return { identificacao, ladoALado: true };
    }

    // Conversa que ja esta com um atendente (ou encerrada) nao passa pelo bot.
    if (identificacao.statusConversa !== StatusConversa.BOT) {
      // Recorrente com cadastro completo entra direto na fila (ETP1): ja recebe
      // uma sugestao de atendente.
      if (
        identificacao.novaConversa &&
        identificacao.statusConversa === StatusConversa.AGUARDANDO
      ) {
        await this.fila.sugerirAtendente(clinicaId, identificacao.conversaId);
        await this.avisarSeFechado(clinicaId, identificacao.conversaId);
      }

      // Paciente que volta a uma conversa que ja estava na fila (Lote 2).
      if (
        !identificacao.novaConversa &&
        identificacao.statusConversa === StatusConversa.AGUARDANDO
      ) {
        await this.avisarRetorno(clinicaId, identificacao);
      }

      // Assistente de IA (Lote 3): so texto, e so depois da triagem. Liga
      // por clinica; desligado, nem enfileira.
      if (
        identificacao.mensagemId &&
        evento.tipoMensagem === TipoMensagem.TEXTO &&
        (identificacao.statusConversa === StatusConversa.AGUARDANDO ||
          identificacao.statusConversa === StatusConversa.EM_ATENDIMENTO)
      ) {
        await this.assistente.enfileirarSeLigado({
          clinicaId,
          conversaId: identificacao.conversaId,
          mensagemId: identificacao.mensagemId,
        });
      }

      return { identificacao };
    }

    const triagem = await this.triagem.processar(
      clinicaId,
      identificacao.conversaId,
      evento,
    );

    // Triagem concluida = conversa na fila: e o momento de sugerir quem atende.
    if (triagem.acao === 'ESCALOU') {
      await this.fila.sugerirAtendente(clinicaId, identificacao.conversaId);
    }

    this.logger.log(
      `Triagem da conversa ${identificacao.conversaId}: ${triagem.acao}`,
    );

    return { identificacao, triagem };
  }

  /**
   * Fora do expediente, o paciente que pulou a triagem fica sabendo quando a
   * equipe responde (Lote 5). Falha no envio vira log: ele ja esta na fila.
   */
  private async avisarSeFechado(
    clinicaId: string,
    conversaId: string,
  ): Promise<void> {
    try {
      await this.triagem.avisarSeFechado(clinicaId, conversaId);
    } catch (erro) {
      this.logger.error(
        `Aviso de fora do horario falhou na conversa ${conversaId}: ${
          erro instanceof Error ? erro.message : String(erro)
        }`,
      );
    }
  }

  /**
   * Sugere a conversa a quem atendeu da ultima vez e avisa o paciente. Falha
   * aqui vira log: o paciente ja esta na fila, e a sugestao por carga continua
   * valendo.
   */
  private async avisarRetorno(
    clinicaId: string,
    identificacao: { conversaId: string; mensagemId?: string },
  ): Promise<void> {
    try {
      const atendente = await this.fila.sugerirNoRetorno(
        clinicaId,
        identificacao.conversaId,
        identificacao.mensagemId,
      );

      if (atendente) {
        await this.envio.enviarTexto(
          clinicaId,
          identificacao.conversaId,
          textoDoBot(
            await this.roteiro.doBot(clinicaId),
            'retornoAoAtendente',
            { atendente: primeiroNomeDoAtendente(atendente.nome) },
          ),
        );
      }
    } catch (erro) {
      this.logger.error(
        `Retorno ao atendente falhou na conversa ${identificacao.conversaId}: ${
          erro instanceof Error ? erro.message : String(erro)
        }`,
      );
    }
  }

}
