import { Body, Controller, Post } from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { UsuarioAutenticado } from '../auth/auth.types';
import { Roles, UsuarioAtual } from '../auth/decorators';
import { SystemQueueService } from '../queue/system-queue.service';

class QueuePingDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  origem?: string;
}

/**
 * Endpoints de diagnostico. `POST /api/system/queue-ping` fecha o circuito
 * HTTP -> BullMQ (Redis) -> worker -> Socket.io, provando que a infra esta
 * conversando. Restrito a ADMIN por ser ferramenta de operacao.
 */
@Controller('system')
export class SystemController {
  constructor(private readonly systemQueue: SystemQueueService) {}

  @Post('queue-ping')
  @Roles(PapelUsuario.ADMIN)
  async queuePing(
    @UsuarioAtual() autor: UsuarioAutenticado,
    @Body() body: QueuePingDto,
  ): Promise<{ jobId: string; enfileiradoEm: string }> {
    const jobId = await this.systemQueue.enfileirarPing(
      body.origem ?? autor.email,
    );

    return { jobId, enfileiradoEm: new Date().toISOString() };
  }
}
