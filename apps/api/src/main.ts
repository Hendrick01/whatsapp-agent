import 'reflect-metadata';
import cookieParser from 'cookie-parser';
import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { LoggerMascarado } from './logs/logger-mascarado';
import { parserDoWebhook, ROTA_WEBHOOK } from './whatsapp/corpo-webhook';

async function bootstrap(): Promise<void> {
  // `rawBody` preserva o corpo exato da requisicao, sem o qual nao da para
  // conferir a assinatura HMAC do webhook da Meta (reserializar o JSON muda os
  // bytes e quebra o hash).
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    // Mascara de telefone em todo log da API (Lote 4), desde a primeira
    // linha do boot. Na opcao do create, e nao com bufferLogs + useLogger:
    // assim nenhum log se perde se o boot cair antes do useLogger.
    logger: new LoggerMascarado(),
  });
  const config = app.get(ConfigService);

  app.setGlobalPrefix('api');
  configurarProxy(app, config);
  // Antes do parser global, que o Nest so registra no `listen`: o webhook da
  // Meta pode trazer ate 3 MB, e o global aceita 100 kB (ver corpo-webhook.ts).
  app.use(ROTA_WEBHOOK, parserDoWebhook());
  // Necessario desde a Fase 14: o refresh token passou a viajar em cookie
  // httpOnly (ETP15), e sem o parser ele nao chega ao controller.
  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.enableCors({
    origin: config.getOrThrow<string[]>('corsOrigins'),
    credentials: true,
  });
  app.enableShutdownHooks();

  const port = config.getOrThrow<number>('port');
  await app.listen(port, '0.0.0.0');

  Logger.log(`API disponivel em http://localhost:${port}/api`, 'Bootstrap');
}

/**
 * Diz ao Express em quais proxies confiar para ler o IP de origem. Importa
 * desde a Fase 14.5: e o IP que alimenta o limite de tentativas de login e a
 * trilha de auditoria da ETP15.
 *
 * O padrao e nao confiar em ninguem, porque confiar no `X-Forwarded-For` sem
 * proxy na frente deixaria qualquer cliente inventar o proprio IP a cada
 * tentativa. O preco do padrao aparece do outro lado: com Nginx ou Cloudflare
 * na frente e `TRUST_PROXY` vazio, todo mundo chega como o mesmo IP e o limite
 * por IP passa a contar a clinica inteira junto — dai o aviso em producao.
 */
function configurarProxy(
  app: NestExpressApplication,
  config: ConfigService,
): void {
  const trustProxy = config.get<string>('trustProxy') ?? '';

  if (trustProxy) {
    // Numero de saltos ou lista de proxies, conforme o Express aceita.
    const saltos = Number(trustProxy);
    app.set('trust proxy', Number.isInteger(saltos) ? saltos : trustProxy);
    return;
  }

  if (config.getOrThrow<string>('env') === 'production') {
    Logger.warn(
      'TRUST_PROXY vazio: o IP usado no limite de login e na auditoria sera o ' +
        'da conexao. Atras de Nginx/Cloudflare isso agrupa a clinica inteira ' +
        'em um IP so — configure o numero de proxies na frente da API.',
      'Bootstrap',
    );
  }
}

void bootstrap();
