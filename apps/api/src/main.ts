import 'reflect-metadata';
import cookieParser from 'cookie-parser';
import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  // `rawBody` preserva o corpo exato da requisicao, sem o qual nao da para
  // conferir a assinatura HMAC do webhook da Meta (reserializar o JSON muda os
  // bytes e quebra o hash).
  const app = await NestFactory.create(AppModule, { rawBody: true });
  const config = app.get(ConfigService);

  app.setGlobalPrefix('api');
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

void bootstrap();
