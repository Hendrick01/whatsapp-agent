import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { LogEntry } from '../types';

const MAX_LOGS = 50;

interface UseRealtimeResult {
  socketId: string | null;
  logs: LogEntry[];
  registrar: (evento: string, detalhe: unknown) => void;
}

/**
 * Mantem a conexao Socket.io do painel e acumula os eventos recebidos.
 * Na Fase 7 este hook passa a assinar as salas de conversa/atendente.
 */
export function useRealtime(): UseRealtimeResult {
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
    const socket: Socket = io({
      path: '/socket.io',
      transports: ['websocket'],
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

    return () => {
      socket.close();
    };
  }, [registrar]);

  return { socketId, logs, registrar };
}
