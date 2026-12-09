import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { toString as qrEmSvg } from 'qrcode';
import { MetaApiClient } from '../whatsapp/meta-api.client';
import { problemaNoLink } from './divulgacao';

export interface DadosDaDivulgacao {
  /** Numero como esta registrado na Meta, so digitos; nulo sem token. */
  numero: string | null;
  /** Por que nao veio o numero, para a tela explicar. */
  aviso: string | null;
}

/**
 * QR da divulgacao (Lote 3). O QR sai em SVG com correcao de erro alta (H,
 * ate 30% do codigo pode faltar): e o que deixa o painel cobrir o centro com
 * a logo da clinica sem o celular deixar de ler. A logo e colocada no
 * navegador e nao passa por aqui.
 */
@Injectable()
export class DivulgacaoService {
  private readonly logger = new Logger(DivulgacaoService.name);

  constructor(private readonly meta: MetaApiClient) {}

  async dados(clinicaId: string): Promise<DadosDaDivulgacao> {
    try {
      const numero = await this.meta.numeroRegistrado(clinicaId);

      return {
        numero,
        aviso: numero
          ? null
          : 'Sem o WhatsApp da empresa ligado neste ambiente: informe o número como está registrado.',
      };
    } catch (erro) {
      this.logger.warn(
        `Numero registrado nao consultado: ${
          erro instanceof Error ? erro.message : String(erro)
        }`,
      );

      return {
        numero: null,
        aviso:
          'A Meta não respondeu agora: informe o número como está registrado.',
      };
    }
  }

  async qr(url: string): Promise<{ url: string; svg: string }> {
    const problema = problemaNoLink(url);

    if (problema) throw new BadRequestException(problema);

    const svg = await qrEmSvg(url, {
      type: 'svg',
      errorCorrectionLevel: 'H',
      margin: 2,
      color: { dark: '#000000', light: '#ffffff' },
    });

    return { url, svg };
  }
}
