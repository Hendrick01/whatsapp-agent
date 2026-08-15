import { Controller, Get, HttpStatus, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import Redis from 'ioredis';
import { Public } from '../auth/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { SystemQueueService } from '../queue/system-queue.service';
import { REDIS_CLIENT } from '../redis/redis.module';
import { CheckResult, Estado, medirCheck } from './health.check';

interface HealthResponse {
  status: Estado;
  ambiente: string;
  uptimeSegundos: number;
  verificadoEm: string;
  checks: Record<string, CheckResult>;
}

/**
 * Publico: o healthcheck precisa responder para o Docker, para o balanceador e
 * para o monitoramento, que nao tem credenciais. Nao expoe dado de negocio.
 */
@Public()
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly systemQueue: SystemQueueService,
  ) {}

  /** Liveness: responde enquanto o processo estiver de pe. */
  @Get('live')
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  /**
   * Readiness: valida Postgres, Redis e a fila BullMQ.
   * Devolve 200 quando tudo esta up e 503 quando alguma dependencia caiu.
   */
  @Get()
  async check(
    @Res({ passthrough: true }) res: Response,
  ): Promise<HealthResponse> {
    const [postgres, redis, fila] = await Promise.all([
      medirCheck(() => this.prisma.ping()),
      medirCheck(async () => {
        await this.redis.ping();
      }),
      medirCheck(() => this.systemQueue.contagens()),
    ]);

    const checks = { postgres, redis, fila };
    const status: Estado = Object.values(checks).every((c) => c.status === 'up')
      ? 'up'
      : 'down';

    res.status(
      status === 'up' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE,
    );

    return {
      status,
      ambiente: process.env.NODE_ENV ?? 'development',
      uptimeSegundos: Math.round(process.uptime()),
      verificadoEm: new Date().toISOString(),
      checks,
    };
  }
}
