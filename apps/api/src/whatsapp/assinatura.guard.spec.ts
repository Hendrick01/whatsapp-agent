import {
  ExecutionContext,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MetaConfig } from '../config/configuration';
import { assinarPayload, HEADER_ASSINATURA } from './assinatura';
import { AssinaturaMetaGuard } from './assinatura.guard';

const SEGREDO = 'segredo-do-app';
const CORPO = Buffer.from('{"object":"whatsapp_business_account"}');

function contexto(
  rawBody: Buffer | undefined,
  assinatura: string | undefined,
): ExecutionContext {
  const requisicao = {
    rawBody,
    ip: '127.0.0.1',
    header: (nome: string) =>
      nome.toLowerCase() === HEADER_ASSINATURA ? assinatura : undefined,
  };

  return {
    switchToHttp: () => ({ getRequest: () => requisicao }),
  } as unknown as ExecutionContext;
}

function guard(meta: Partial<MetaConfig>): AssinaturaMetaGuard {
  const config = {
    getOrThrow: () => ({ appSecret: '', verifyToken: '', ...meta }),
  } as unknown as ConfigService;

  return new AssinaturaMetaGuard(config);
}

describe('AssinaturaMetaGuard', () => {
  it('libera requisicao assinada corretamente', () => {
    const assinatura = assinarPayload(CORPO, SEGREDO);

    expect(
      guard({ appSecret: SEGREDO }).canActivate(contexto(CORPO, assinatura)),
    ).toBe(true);
  });

  it('recusa assinatura invalida com 401', () => {
    expect(() =>
      guard({ appSecret: SEGREDO }).canActivate(
        contexto(CORPO, 'sha256=deadbeef'),
      ),
    ).toThrow(UnauthorizedException);
  });

  it('recusa requisicao sem o header de assinatura', () => {
    expect(() =>
      guard({ appSecret: SEGREDO }).canActivate(contexto(CORPO, undefined)),
    ).toThrow(UnauthorizedException);
  });

  it('recusa quando o corpo cru nao esta disponivel', () => {
    // Se `rawBody: true` sair do bootstrap, o guard bloqueia em vez de liberar.
    expect(() =>
      guard({ appSecret: SEGREDO }).canActivate(
        contexto(undefined, assinarPayload(CORPO, SEGREDO)),
      ),
    ).toThrow(UnauthorizedException);
  });

  it('responde 503 quando o App Secret nao esta configurado, sem aceitar o evento', () => {
    expect(() =>
      guard({ appSecret: '' }).canActivate(
        contexto(CORPO, assinarPayload(CORPO, '')),
      ),
    ).toThrow(ServiceUnavailableException);
  });
});
