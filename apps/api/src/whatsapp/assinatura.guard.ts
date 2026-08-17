import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { MetaConfig } from '../config/configuration';
import { HEADER_ASSINATURA, verificarAssinatura } from './assinatura';

interface RequisicaoComCorpoCru extends Request {
  rawBody?: Buffer;
}

/**
 * Barra qualquer POST no webhook que nao venha assinado pela Meta (ETP5).
 *
 * Nao existe modo de bypass, nem em desenvolvimento: se o App Secret nao estiver
 * configurado, o endpoint responde 503 em vez de aceitar sem conferir. Para
 * testar localmente, o simulador (`scripts/simula-webhook.ts`) assina o payload
 * com o mesmo segredo do `.env`.
 */
@Injectable()
export class AssinaturaMetaGuard implements CanActivate {
  private readonly logger = new Logger(AssinaturaMetaGuard.name);

  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const requisicao = context
      .switchToHttp()
      .getRequest<RequisicaoComCorpoCru>();

    const { appSecret } = this.config.getOrThrow<MetaConfig>('meta');

    if (!appSecret) {
      this.logger.error(
        'META_APP_SECRET nao configurada: webhook recusado (nao ha caminho sem assinatura)',
      );
      throw new ServiceUnavailableException(
        'Integracao com a Meta nao configurada',
      );
    }

    const assinatura = requisicao.header(HEADER_ASSINATURA);

    if (!verificarAssinatura(requisicao.rawBody, assinatura, appSecret)) {
      this.logger.warn(
        `Assinatura invalida no webhook (ip ${requisicao.ip ?? 'desconhecido'})`,
      );
      throw new UnauthorizedException('Assinatura invalida');
    }

    return true;
  }
}
