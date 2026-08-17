import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Logger,
  Post,
  Query,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Public } from '../auth/decorators';
import { MetaConfig } from '../config/configuration';
import { compararEmTempoConstante } from './assinatura';
import { AssinaturaMetaGuard } from './assinatura.guard';
import { CorpoWebhookMeta } from './payload';
import { ResultadoIngestao, WebhookService } from './webhook.service';

/**
 * Webhook da Meta Cloud API (ETP2/ETP5).
 *
 * As duas rotas sao publicas para o `JwtAuthGuard` global — quem chama e a Meta,
 * que nao tem token nosso. Em troca, o GET exige o verify token e o POST exige
 * assinatura HMAC valida.
 */
@Controller('webhooks/whatsapp')
export class WebhookController {
  private readonly logger = new Logger(WebhookController.name);

  constructor(
    private readonly config: ConfigService,
    private readonly webhook: WebhookService,
  ) {}

  /**
   * Handshake de verificacao: a Meta chama uma vez ao cadastrar a URL e espera
   * o `hub.challenge` de volta em texto puro.
   */
  @Public()
  @Get()
  verificar(@Query() query: Record<string, string>): string {
    const { verifyToken } = this.config.getOrThrow<MetaConfig>('meta');

    if (!verifyToken) {
      this.logger.error('META_VERIFY_TOKEN nao configurada');
      throw new ServiceUnavailableException(
        'Integracao com a Meta nao configurada',
      );
    }

    const modo = query['hub.mode'];
    const token = query['hub.verify_token'] ?? '';
    const desafio = query['hub.challenge'] ?? '';

    if (modo !== 'subscribe' || !compararEmTempoConstante(token, verifyToken)) {
      this.logger.warn('Handshake recusado: modo ou verify token invalido');
      throw new ForbiddenException('Verificacao recusada');
    }

    this.logger.log('Handshake do webhook verificado');

    return desafio;
  }

  /**
   * Recebimento dos eventos. Responde 200 mesmo quando nao ha nada para fazer:
   * qualquer outro status faz a Meta reenviar o mesmo webhook, e reenvio de algo
   * que nunca vai dar certo (numero desconhecido, evento sem id) so gera fila.
   */
  @Public()
  @UseGuards(AssinaturaMetaGuard)
  @Post()
  @HttpCode(200)
  async receber(@Body() corpo: CorpoWebhookMeta): Promise<ResultadoIngestao> {
    return this.webhook.ingerir(corpo);
  }
}
