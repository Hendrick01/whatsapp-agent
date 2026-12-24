import { Logger } from '@nestjs/common';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { PapelUsuario } from '@prisma/client';
import { Server, Socket } from 'socket.io';
import { UsuarioAutenticado } from '../auth/auth.types';
import { TokenService } from '../auth/token.service';
import { corsOriginsFromEnv } from '../config/cors';
import { PrismaService } from '../prisma/prisma.service';
import { UnidadesService } from '../unidades/unidades.service';

/** Sala por clinica: a base do isolamento multi-tenant no tempo real. */
export const salaDaClinica = (clinicaId: string) => `clinica:${clinicaId}`;

/** Quem ve as conversas de todas as unidades (Lote 5). */
export const salaSemRestricao = (clinicaId: string) =>
  `clinica:${clinicaId}:todas`;

/** Quem atende esta unidade e so as suas (Lote 5). */
export const salaDaUnidade = (clinicaId: string, unidadeId: string) =>
  `clinica:${clinicaId}:unidade:${unidadeId}`;

const salaDoUsuario = (usuarioId: string) => `usuario:${usuarioId}`;

/**
 * Eventos crus do webhook, com texto e telefone mas ainda sem conversa: so
 * para quem ve todas as unidades. O painel de conversas nao depende deles.
 */
const SO_SEM_RESTRICAO = new Set([
  'whatsapp:mensagem-recebida',
  'whatsapp:status-mensagem',
]);

interface SocketAutenticado extends Socket {
  data: { usuario?: UsuarioAutenticado };
}

/**
 * Canal de tempo real do painel (ETP6/ETP13).
 *
 * O handshake exige o mesmo access token do HTTP; conexoes sem token valido sao
 * derrubadas antes de receber qualquer evento.
 *
 * Desde o Lote 5 (clinica com unidades) todo evento que leva `conversaId` so
 * chega a quem ve a conversa: a sala da unidade dela mais a de quem ve todas,
 * ou a clinica inteira quando a conversa ainda nao tem unidade. A regra mora
 * aqui, e nao em cada servico, para que um evento novo ja nasca protegido.
 */
@WebSocketGateway({
  cors: { origin: corsOriginsFromEnv(), credentials: true },
})
export class RealtimeGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(RealtimeGateway.name);

  /**
   * Eventos de conversa esperam a consulta da unidade; a fila por clinica
   * garante que saiam na ordem em que foram emitidos.
   */
  private readonly emitindo = new Map<string, Promise<void>>();

  @WebSocketServer()
  private server!: Server;

  constructor(
    private readonly tokens: TokenService,
    private readonly unidades: UnidadesService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: SocketAutenticado): Promise<void> {
    const token = extrairToken(client);

    if (!token) {
      return this.recusar(client, 'token ausente');
    }

    try {
      const usuario = await this.tokens.verificarAccessToken(token);

      // Senha temporaria ou 2FA pendente: a API so abre as rotas que resolvem a
      // pendencia, e as conversas da empresa vazariam por aqui (Lote 17).
      if (usuario.deveTrocarSenha || usuario.precisa2fa) {
        return this.recusar(client, 'sessão restrita');
      }

      // O token vale 15 minutos, mas a conexao fica aberta o dia todo: quem foi
      // desativado depois de o token sair nao pode abrir uma nova (Lote 16).
      const conta = await this.prisma.usuario.findUnique({
        where: { id: usuario.id },
        select: { ativo: true },
      });

      if (!conta?.ativo) {
        return this.recusar(client, 'conta desativada');
      }

      client.data.usuario = usuario;
      await client.join([
        salaDaClinica(usuario.clinicaId),
        salaDoUsuario(usuario.id),
        ...(await this.salasDeUnidade(usuario)),
      ]);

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

  /**
   * Broadcast restrito aos usuarios de uma clinica. Com `conversaId` no
   * payload, restrito tambem a quem ve a conversa (Lote 5).
   */
  broadcastParaClinica<T>(clinicaId: string, event: string, payload: T): void {
    if (SO_SEM_RESTRICAO.has(event)) {
      this.server?.to(salaSemRestricao(clinicaId)).emit(event, payload);
      return;
    }

    const conversaId = conversaDoPayload(payload);

    if (!conversaId) {
      this.server?.to(salaDaClinica(clinicaId)).emit(event, payload);
      return;
    }

    const anterior = this.emitindo.get(clinicaId) ?? Promise.resolve();
    const proximo = anterior
      .then(async () => {
        const unidadeId = await this.unidades.unidadeDaConversa(
          clinicaId,
          conversaId,
        );

        this.server
          ?.to(
            unidadeId
              ? [salaSemRestricao(clinicaId), salaDaUnidade(clinicaId, unidadeId)]
              : salaDaClinica(clinicaId),
          )
          .emit(event, payload);
      })
      .catch((erro: unknown) =>
        // Na duvida, ninguem recebe: o painel se corrige na proxima leitura,
        // e um evento a mais para a unidade errada nao tem volta.
        this.logger.warn(
          `Evento ${event} da conversa ${conversaId} nao saiu: ${
            erro instanceof Error ? erro.message : String(erro)
          }`,
        ),
      );

    this.emitindo.set(clinicaId, proximo);
    void proximo.finally(() => {
      if (this.emitindo.get(clinicaId) === proximo) {
        this.emitindo.delete(clinicaId);
      }
    });
  }

  /**
   * O admin trocou as unidades (ou o papel) de alguem: as conexoes abertas
   * dessa pessoa mudam de sala na hora, sem esperar ela recarregar o painel.
   */
  async atualizarSalasDoUsuario(usuario: {
    id: string;
    clinicaId: string;
    papel: PapelUsuario;
  }): Promise<void> {
    if (!this.server) {
      return;
    }

    const novas = await this.salasDeUnidade(usuario);
    const prefixo = `${salaDaClinica(usuario.clinicaId)}:`;
    const sockets = await this.server
      .in(salaDoUsuario(usuario.id))
      .fetchSockets();

    for (const socket of sockets) {
      for (const sala of socket.rooms) {
        if (sala.startsWith(prefixo)) {
          socket.leave(sala);
        }
      }

      socket.join(novas);
    }
  }

  /**
   * A pessoa foi desativada ou mudou de funcao (Lote 16): fecha as conexoes
   * abertas dela. O painel responde ao aviso renovando a sessao: quem foi
   * desativado cai no login, e quem mudou de funcao volta ja com a nova.
   */
  encerrarConexoes(usuarioId: string, motivo: string): void {
    const conexoes = this.server?.in(salaDoUsuario(usuarioId));

    conexoes?.emit('system:unauthorized', { motivo });
    conexoes?.disconnectSockets(true);
  }

  private async salasDeUnidade(usuario: {
    id: string;
    clinicaId: string;
    papel: PapelUsuario;
  }): Promise<string[]> {
    const unidadeIds = await this.unidades.unidadesDe(usuario);

    return unidadeIds.length === 0
      ? [salaSemRestricao(usuario.clinicaId)]
      : unidadeIds.map((id) => salaDaUnidade(usuario.clinicaId, id));
  }

  private recusar(client: SocketAutenticado, motivo: string): void {
    this.logger.warn(`Conexao recusada (${motivo}): ${client.id}`);
    client.emit('system:unauthorized', { motivo });
    client.disconnect(true);
  }
}

function conversaDoPayload(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null) {
    return undefined;
  }

  const conversaId = (payload as { conversaId?: unknown }).conversaId;

  return typeof conversaId === 'string' && conversaId !== ''
    ? conversaId
    : undefined;
}

function extrairToken(client: Socket): string | undefined {
  const { auth, headers } = client.handshake;
  const doAuth = typeof auth?.token === 'string' ? auth.token : undefined;
  const doHeader = headers.authorization?.startsWith('Bearer ')
    ? headers.authorization.slice('Bearer '.length)
    : undefined;

  return doAuth ?? doHeader;
}
