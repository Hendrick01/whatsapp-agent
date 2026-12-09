import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TranscricaoConfig } from '../config/configuration';
import { extensaoDe } from '../midia/armazenamento';

export class ErroDaTranscricao extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'ErroDaTranscricao';
  }
}

/**
 * Cliente da transcrição de áudio (Lote 3). Multipart no formato do OpenAI
 * (`/v1/audio/transcriptions`), que o whisper.cpp e o faster-whisper também
 * falam: o servidor pode ser uma máquina da clínica, sem voz de paciente
 * saindo para fora.
 */
@Injectable()
export class TranscricaoClient {
  constructor(private readonly config: ConfigService) {}

  private get transcricao(): TranscricaoConfig {
    return this.config.getOrThrow<TranscricaoConfig>('transcricao');
  }

  get configurado(): boolean {
    return this.transcricao.url !== '';
  }

  async transcrever(audio: Buffer, mime: string): Promise<string> {
    const { url, modelo, chave, tempoLimiteMs } = this.transcricao;

    if (!url) throw new ErroDaTranscricao('TRANSCRICAO_URL não configurada');

    const corpo = new FormData();
    corpo.append(
      'file',
      new Blob([new Uint8Array(audio)], { type: mime }),
      `audio${extensaoDe(mime)}`,
    );
    if (modelo) corpo.append('model', modelo);
    corpo.append('language', 'pt');
    corpo.append('response_format', 'json');

    let resposta: Response;

    try {
      resposta = await globalThis.fetch(url, {
        method: 'POST',
        headers: chave ? { Authorization: `Bearer ${chave}` } : {},
        body: corpo,
        signal: AbortSignal.timeout(tempoLimiteMs),
      });
    } catch (erro) {
      const nome = (erro as { name?: unknown } | null)?.name;

      if (nome === 'TimeoutError' || nome === 'AbortError') {
        throw new ErroDaTranscricao(
          `A transcrição não respondeu em ${Math.round(tempoLimiteMs / 1000)} s`,
        );
      }

      throw new ErroDaTranscricao(
        `Sem conexão com a transcrição: ${erro instanceof Error ? erro.message : String(erro)}`,
      );
    }

    if (!resposta.ok) {
      throw new ErroDaTranscricao(`A transcrição respondeu ${resposta.status}`);
    }

    let lido: unknown;

    try {
      lido = await resposta.json();
    } catch {
      throw new ErroDaTranscricao(
        'A transcrição respondeu algo que não é JSON',
      );
    }

    const texto = (lido as { text?: unknown } | null)?.text;

    if (typeof texto !== 'string') {
      throw new ErroDaTranscricao('A transcrição respondeu sem texto');
    }

    return texto;
  }
}
