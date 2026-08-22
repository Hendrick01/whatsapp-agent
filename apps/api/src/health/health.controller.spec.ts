import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Response } from 'express';
import { SystemQueueService } from '../queue/system-queue.service';
import { PrismaService } from '../prisma/prisma.service';
import { REDIS_CLIENT } from '../redis/redis.module';
import { MidiaQueueService } from '../midia/midia-queue.service';
import { WhatsappQueueService } from '../whatsapp/whatsapp-queue.service';
import { HealthController } from './health.controller';

function fakeResponse(): Response & { statusCode?: number } {
  const res = {
    status(code: number) {
      res.statusCode = code;
      return res;
    },
  } as unknown as Response & { statusCode?: number };
  return res;
}

describe('HealthController', () => {
  const prisma = { ping: jest.fn() };
  const redis = { ping: jest.fn() };
  const systemQueue = { contagens: jest.fn() };
  const whatsappQueue = { contagens: jest.fn() };
  const midiaQueue = { contagens: jest.fn() };

  let controller: HealthController;

  beforeEach(async () => {
    jest.resetAllMocks();

    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: PrismaService, useValue: prisma },
        { provide: REDIS_CLIENT, useValue: redis },
        { provide: SystemQueueService, useValue: systemQueue },
        { provide: WhatsappQueueService, useValue: whatsappQueue },
        { provide: MidiaQueueService, useValue: midiaQueue },
      ],
    }).compile();

    controller = moduleRef.get(HealthController);
  });

  it('liveness responde ok sem tocar nas dependencias', () => {
    expect(controller.live()).toEqual({ status: 'ok' });
    expect(prisma.ping).not.toHaveBeenCalled();
  });

  it('reporta up e 200 quando todas as dependencias respondem', async () => {
    prisma.ping.mockResolvedValue(undefined);
    redis.ping.mockResolvedValue('PONG');
    systemQueue.contagens.mockResolvedValue({ waiting: 0, active: 0 });
    whatsappQueue.contagens.mockResolvedValue({ waiting: 0, active: 0 });
    midiaQueue.contagens.mockResolvedValue({ waiting: 0, active: 0 });

    const res = fakeResponse();
    const body = await controller.check(res);

    expect(body.status).toBe('up');
    expect(body.checks.postgres.status).toBe('up');
    expect(body.checks.redis.status).toBe('up');
    expect(body.checks.fila.status).toBe('up');
    expect(body.checks.filaWhatsapp.status).toBe('up');
    expect(res.statusCode).toBe(HttpStatus.OK);
  });

  it('reporta down e 503 quando o postgres falha, sem derrubar os demais checks', async () => {
    prisma.ping.mockRejectedValue(new Error('connection refused'));
    redis.ping.mockResolvedValue('PONG');
    systemQueue.contagens.mockResolvedValue({ waiting: 0 });
    whatsappQueue.contagens.mockResolvedValue({ waiting: 0 });
    midiaQueue.contagens.mockResolvedValue({ waiting: 0 });

    const res = fakeResponse();
    const body = await controller.check(res);

    expect(body.status).toBe('down');
    expect(body.checks.postgres).toMatchObject({
      status: 'down',
      erro: 'connection refused',
    });
    expect(body.checks.redis.status).toBe('up');
    expect(res.statusCode).toBe(HttpStatus.SERVICE_UNAVAILABLE);
  });
});
