import { Logger } from '@nestjs/common';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { UsuarioAutenticado } from '../auth/auth.types';
import { TokenService } from '../auth/token.service';
import { corsOriginsFromEnv } from '../config/cors';

/** Sala por clinica: a base do isolamento multi-tenant no tempo real. */
export const salaDaClinica = (clinicaId: string) => `clinica:${clinicaId}`;

interface SocketAutenticado extends Socket {
  data: { usuario?: UsuarioAutenticado };
}

/**
 * Canal de tempo real do painel (ETP6/ETP13).
 *
 * O handshake exige o mesmo access token do HTTP; conexoes sem token valido sao
 * derrubadas antes de receber qualquer evento.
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

  constructor(private readonly tokens: TokenService) {}

  async handleConnection(client: SocketAutenticado): Promise<void> {
    const token = extrairToken(client);

    if (!token) {
      return this.recusar(client, 'token ausente');
    }

    try {
      const usuario = await this.tokens.verificarAccessToken(token);
      client.data.usuario = usuario;
      await client.join(salaDaClinica(usuario.clinicaId));

      this.logger.log(`Conectado: ${usuario.email} (${client.id})`);
      client.emit('system:hello', {
        socketId: client.id,
        usuario: { id: usuario.id, email: usuario.email, papel: usuario.papel },
        at: new Date().toISOString(),
      });
    } catch {
      this.recusar(client, 'token invalido');
    }
  }

  handleDisconnect(client: SocketAutenticado): void {
    const identificacao = client.data.usuario?.email ?? client.id;
    this.logger.log(`Desconectado: ${identificacao}`);
  }

  @SubscribeMessage('system:ping')
  handlePing(): { event: string; data: { at: string } } {
    return { event: 'system:pong', data: { at: new Date().toISOString() } };
  }

  /** Broadcast para todos os clientes conectados (eventos de sistema). */
  broadcast<T>(event: string, payload: T): void {
    this.server?.emit(event, payload);
  }

  /** Broadcast restrito aos usuarios de uma clinica. */
  broadcastParaClinica<T>(clinicaId: string, event: string, payload: T): void {
    this.server?.to(salaDaClinica(clinicaId)).emit(event, payload);
  }

  private recusar(client: SocketAutenticado, motivo: string): void {
    this.logger.warn(`Conexao recusada (${motivo}): ${client.id}`);
    client.emit('system:unauthorized', { motivo });
    client.disconnect(true);
  }
}

function extrairToken(client: Socket): string | undefined {
  const { auth, headers } = client.handshake;
  const doAuth = typeof auth?.token === 'string' ? auth.token : undefined;
  const doHeader = headers.authorization?.startsWith('Bearer ')
    ? headers.authorization.slice('Bearer '.length)
    : undefined;

  return doAuth ?? doHeader;
}
