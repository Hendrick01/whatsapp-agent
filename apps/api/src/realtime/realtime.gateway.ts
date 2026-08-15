import { Logger } from '@nestjs/common';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { corsOriginsFromEnv } from '../config/cors';

/**
 * Canal de tempo real do painel (ETP6/ETP13).
 *
 * Na Fase 1 ele so prova a conexao ponta a ponta; autenticacao por JWT e salas
 * por clinica/atendente entram junto com a Fase 2 e a Fase 7.
 */
@WebSocketGateway({
  cors: { origin: corsOriginsFromEnv(), credentials: true },
})
export class RealtimeGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer()
  private server!: Server;

  handleConnection(client: Socket): void {
    this.logger.log(`Cliente conectado: ${client.id}`);
    client.emit('system:hello', {
      socketId: client.id,
      at: new Date().toISOString(),
    });
  }

  handleDisconnect(client: Socket): void {
    this.logger.log(`Cliente desconectado: ${client.id}`);
  }

  @SubscribeMessage('system:ping')
  handlePing(): { event: string; data: { at: string } } {
    return { event: 'system:pong', data: { at: new Date().toISOString() } };
  }

  /** Broadcast para todos os clientes conectados. */
  broadcast<T>(event: string, payload: T): void {
    this.server?.emit(event, payload);
  }
}
