import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { obterAccessToken, renovarSessao } from '../lib/api';
import type { LogEntry } from '../types';

const MAX_LOGS = 50;

interface UseRealtimeResult {
  socketId: string | null;
  logs: LogEntry[];
  registrar: (evento: string, detalhe: unknown) => void;
}

/**
 * Mantem a conexao Socket.io autenticada do painel e acumula os eventos.
 * Na Fase 7 este hook passa a assinar as salas de conversa/atendente.
 */
export function useRealtime(ativo: boolean): UseRealtimeResult {
  const [socketId, setSocketId] = useState<string | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const proximoId = useRef(0);

  const registrar = useCallback((evento: string, detalhe: unknown) => {
    const entrada: LogEntry = {
      id: ++proximoId.current,
      evento,
      detalhe: typeof detalhe === 'string' ? detalhe : JSON.stringify(detalhe),
      em: new Date().toLocaleTimeString('pt-BR'),
    };

    setLogs((anteriores) => [entrada, ...anteriores].slice(0, MAX_LOGS));
  }, []);

  useEffect(() => {
    if (!ativo) {
      setSocketId(null);
      return;
    }

    const socket: Socket = io({
      path: '/socket.io',
      transports: ['websocket'],
      // Callback (e nao objeto fixo): a cada reconexao o token atual e lido de
      // novo, entao uma renovacao no meio do expediente nao quebra o socket.
      auth: (cb) => cb({ token: obterAccessToken() }),
    });

    socket.on('connect', () => {
      setSocketId(socket.id ?? null);
      registrar('socket', 'conectado');
    });
    socket.on('disconnect', () => {
      setSocketId(null);
      registrar('socket', 'desconectado');
    });
    socket.on('system:hello', (payload) => registrar('system:hello', payload));
    socket.on('system:queue-processed', (payload) =>
      registrar('system:queue-processed', payload),
    );
    socket.on('system:unauthorized', (payload) => {
      registrar('system:unauthorized', payload);
      void renovarSessao().then((renovou) => {
        if (renovou) socket.connect();
      });
    });

    return () => {
      socket.close();
    };
  }, [ativo, registrar]);

  return { socketId, logs, registrar };
}
