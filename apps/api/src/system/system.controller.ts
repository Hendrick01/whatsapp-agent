import { Body, Controller, Post } from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { SystemQueueService } from '../queue/system-queue.service';

class QueuePingDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  origem?: string;
}

/**
 * Endpoints de diagnostico da Fase 1.
 *
 * `POST /api/system/queue-ping` fecha o circuito HTTP -> BullMQ (Redis) ->
 * worker -> Socket.io, provando que toda a infra esta conversando.
 */
@Controller('system')
export class SystemController {
  constructor(private readonly systemQueue: SystemQueueService) {}

  @Post('queue-ping')
  async queuePing(
    @Body() body: QueuePingDto,
  ): Promise<{ jobId: string; enfileiradoEm: string }> {
    const jobId = await this.systemQueue.enfileirarPing(body.origem ?? 'api');

    return { jobId, enfileiradoEm: new Date().toISOString() };
  }
}
