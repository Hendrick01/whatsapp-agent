import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MetaConfig } from '../config/configuration';
import { WebhookController } from './webhook.controller';
import { WebhookService } from './webhook.service';

const VERIFY_TOKEN = 'token-de-verificacao';

function controller(
  meta: Partial<MetaConfig>,
  webhook: Partial<WebhookService> = {},
): WebhookController {
  const config = {
    getOrThrow: () => ({ appSecret: '', verifyToken: '', ...meta }),
  } as unknown as ConfigService;

  return new WebhookController(config, webhook as WebhookService);
}

describe('WebhookController: handshake', () => {
  it('devolve o challenge quando modo e token conferem', () => {
    const resposta = controller({ verifyToken: VERIFY_TOKEN }).verificar({
      'hub.mode': 'subscribe',
      'hub.verify_token': VERIFY_TOKEN,
      'hub.challenge': '1234567890',
    });

    expect(resposta).toBe('1234567890');
  });

  it('recusa token errado', () => {
    expect(() =>
      controller({ verifyToken: VERIFY_TOKEN }).verificar({
        'hub.mode': 'subscribe',
        'hub.verify_token': 'errado',
        'hub.challenge': '1',
      }),
    ).toThrow(ForbiddenException);
  });

  it('recusa modo diferente de subscribe', () => {
    expect(() =>
      controller({ verifyToken: VERIFY_TOKEN }).verificar({
        'hub.mode': 'unsubscribe',
        'hub.verify_token': VERIFY_TOKEN,
        'hub.challenge': '1',
      }),
    ).toThrow(ForbiddenException);
  });

  it('recusa requisicao sem parametros', () => {
    expect(() => controller({ verifyToken: VERIFY_TOKEN }).verificar({})).toThrow(
      ForbiddenException,
    );
  });

  it('responde 503 quando o verify token nao esta configurado', () => {
    expect(() =>
      controller({ verifyToken: '' }).verificar({
        'hub.mode': 'subscribe',
        'hub.verify_token': '',
        'hub.challenge': '1',
      }),
    ).toThrow(ServiceUnavailableException);
  });
});

describe('WebhookController: recebimento', () => {
  it('delega a ingestao e devolve o resumo', async () => {
    const ingerir = jest
      .fn()
      .mockResolvedValue({ enfileirados: 1, duplicados: 0, ignorados: 0 });

    const resposta = await controller(
      { appSecret: 'x' },
      { ingerir } as unknown as WebhookService,
    ).receber({ object: 'whatsapp_business_account' });

    expect(ingerir).toHaveBeenCalledWith({
      object: 'whatsapp_business_account',
    });
    expect(resposta).toEqual({ enfileirados: 1, duplicados: 0, ignorados: 0 });
  });
});
