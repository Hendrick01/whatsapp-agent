import { Body, Controller, INestApplication, Post, Req } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request } from 'express';
import { parserDoWebhook, ROTA_WEBHOOK } from './corpo-webhook';

@Controller()
class EcoController {
  @Post('webhooks/whatsapp')
  webhook(
    @Body() corpo: { itens?: string[] },
    @Req() requisicao: Request & { rawBody?: Buffer },
  ) {
    return {
      itens: corpo.itens?.length ?? 0,
      bytesCrus: requisicao.rawBody?.length ?? 0,
    };
  }

  @Post('outra')
  outra(@Body() corpo: { nome?: string; itens?: string[] }) {
    return { nome: corpo.nome ?? null, itens: corpo.itens?.length ?? 0 };
  }
}

/** Corpo JSON com aproximadamente `kb` kilobytes. */
function corpoDe(kb: number): string {
  const itens = Array.from({ length: kb }, () => 'x'.repeat(1000));
  return JSON.stringify({ itens });
}

describe('parserDoWebhook', () => {
  let app: INestApplication;
  let base: string;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      controllers: [EcoController],
    }).compile();

    // Mesma montagem do `main.ts`: corpo cru ligado, prefixo `api` e o parser
    // do webhook registrado antes de o Nest registrar o global.
    app = modulo.createNestApplication<NestExpressApplication>({
      rawBody: true,
      logger: false,
    });
    app.setGlobalPrefix('api');
    app.use(ROTA_WEBHOOK, parserDoWebhook());
    await app.listen(0, '127.0.0.1');

    base = (await app.getUrl()).replace('[::1]', '127.0.0.1');
  });

  afterAll(async () => {
    await app.close();
  });

  const postar = (rota: string, corpo: string) =>
    fetch(`${base}${rota}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: corpo,
    });

  it('aceita no webhook um corpo bem acima dos 100 kB do Express', async () => {
    const corpo = corpoDe(1500);
    const resposta = await postar(ROTA_WEBHOOK, corpo);

    expect(resposta.status).toBe(201);
    expect(await resposta.json()).toEqual({
      itens: 1500,
      bytesCrus: Buffer.byteLength(corpo),
    });
  });

  it('recusa no webhook o que passa dos 3 MB da Meta', async () => {
    const resposta = await postar(ROTA_WEBHOOK, corpoDe(3200));

    expect(resposta.status).toBe(413);
  });

  it('deixa as outras rotas com o parser global do Nest', async () => {
    const resposta = await postar('/api/outra', JSON.stringify({ nome: 'ok' }));

    expect(resposta.status).toBe(201);
    expect(await resposta.json()).toEqual({ nome: 'ok', itens: 0 });
  });

  it('mantem o limite de 100 kB nas outras rotas', async () => {
    const resposta = await postar('/api/outra', corpoDe(200));

    expect(resposta.status).toBe(413);
  });
});
