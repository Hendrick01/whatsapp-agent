import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IaConfig } from '../config/configuration';
import { MensagemDoChat } from './assistente';

export class ErroDoModelo extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'ErroDoModelo';
  }
}

/**
 * Cliente do modelo de IA (Lote 3). Um POST com JSON no formato de chat do
 * OpenAI, e nada mais: o mesmo código fala com um servidor próprio ou com um
 * serviço externo, e trocar de modelo é trocar `IA_URL` e `IA_MODELO`.
 */
@Injectable()
export class ModeloClient {
  constructor(private readonly config: ConfigService) {}

  private get ia(): IaConfig {
    return this.config.getOrThrow<IaConfig>('ia');
  }

  get configurado(): boolean {
    return this.ia.url !== '';
  }

  /** Nome para a tela: o modelo, ou o servidor quando o modelo é o padrão dele. */
  get descricao(): string | null {
    if (!this.configurado) return null;
    return this.ia.modelo || new URL(this.ia.url).host;
  }

  async conversar(mensagens: MensagemDoChat[]): Promise<string> {
    const { url, modelo, chave, tempoLimiteMs } = this.ia;

    if (!url) throw new ErroDoModelo('IA_URL não configurada');

    let resposta: Response;

    try {
      resposta = await globalThis.fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(chave ? { Authorization: `Bearer ${chave}` } : {}),
        },
        body: JSON.stringify({
          ...(modelo ? { model: modelo } : {}),
          messages: mensagens,
          temperature: 0.2,
          max_tokens: 400,
          stream: false,
        }),
        signal: AbortSignal.timeout(tempoLimiteMs),
      });
    } catch (erro) {
      // Por nome: o DOMException do abort não passa no instanceof do Jest.
      const nome = (erro as { name?: unknown } | null)?.name;

      if (nome === 'TimeoutError' || nome === 'AbortError') {
        throw new ErroDoModelo(
          `O modelo não respondeu em ${Math.round(tempoLimiteMs / 1000)} s`,
        );
      }

      throw new ErroDoModelo(
        `Sem conexão com o modelo: ${erro instanceof Error ? erro.message : String(erro)}`,
      );
    }

    if (!resposta.ok) {
      throw new ErroDoModelo(`O modelo respondeu ${resposta.status}`);
    }

    let corpo: unknown;

    try {
      corpo = await resposta.json();
    } catch {
      throw new ErroDoModelo('O modelo respondeu algo que não é JSON');
    }

    const conteudo = (
      corpo as { choices?: { message?: { content?: unknown } }[] }
    )?.choices?.[0]?.message?.content;

    if (typeof conteudo !== 'string' || !conteudo.trim()) {
      throw new ErroDoModelo('O modelo respondeu sem texto');
    }

    return conteudo;
  }
}
