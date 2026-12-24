import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { io, type Socket } from 'socket.io-client';
import { obterAccessToken, renovarSessao } from '../lib/api';
import type { LogEntry } from '../types';

const MAX_LOGS = 50;

interface RealtimeValor {
  socketId: string | null;
  logs: LogEntry[];
  registrar: (evento: string, detalhe: unknown) => void;
  /** Assina um evento do servidor. Devolve a funcao de cancelamento. */
  assinar: (evento: string, handler: (payload: unknown) => void) => () => void;
}

const RealtimeContext = createContext<RealtimeValor | null>(null);

/**
 * Uma unica conexao Socket.io para o painel inteiro (ETP6/ETP13).
 *
 * Antes cada tela abriria seu proprio socket; com o painel de conversas em tempo
 * real isso viraria uma conexao por componente. O provider centraliza a conexao e
 * distribui os eventos para quem assinar.
 */
export function RealtimeProvider({
  ativo,
  aoRenovar,
  children,
}: {
  ativo: boolean;
  /**
   * Chamado quando o servidor derruba a conexao e a sessao se renova (Lote 16):
   * a funcao da pessoa pode ter mudado, e o menu depende dela.
   */
  aoRenovar?: () => Promise<void>;
  children: ReactNode;
}) {
  const [socketId, setSocketId] = useState<string | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const proximoId = useRef(0);
  const socketRef = useRef<Socket | null>(null);
  const assinantes = useRef(new Map<string, Set<(payload: unknown) => void>>());
  // Por ref: trocar a funcao a cada render nao pode refazer a conexao.
  const aoRenovarRef = useRef(aoRenovar);
  aoRenovarRef.current = aoRenovar;

  const registrar = useCallback((evento: string, detalhe: unknown) => {
    const entrada: LogEntry = {
      id: ++proximoId.current,
      evento,
      detalhe: typeof detalhe === 'string' ? detalhe : JSON.stringify(detalhe),
      em: new Date().toLocaleTimeString('pt-BR'),
    };

    setLogs((anteriores) => [entrada, ...anteriores].slice(0, MAX_LOGS));
  }, []);

  const assinar = useCallback(
    (evento: string, handler: (payload: unknown) => void) => {
      const atuais = assinantes.current.get(evento) ?? new Set();
      atuais.add(handler);
      assinantes.current.set(evento, atuais);

      // Componente que monta depois do socket precisa registrar o listener agora.
      socketRef.current?.on(evento, handler);

      return () => {
        atuais.delete(handler);
        socketRef.current?.off(evento, handler);
      };
    },
    [],
  );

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

    socketRef.current = socket;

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
        if (!renovou) return;
        socket.connect();
        // Sem resposta, o menu fica como estava: a API continua recusando o que
        // a funcao nova nao pode.
        aoRenovarRef.current?.().catch(() => undefined);
      });
    });

    // Reassina o que ja tinha sido pedido antes de o socket existir.
    for (const [evento, handlers] of assinantes.current) {
      for (const handler of handlers) {
        socket.on(evento, handler);
      }
    }

    return () => {
      socketRef.current = null;
      socket.close();
    };
  }, [ativo, registrar]);

  const valor = useMemo(
    () => ({ socketId, logs, registrar, assinar }),
    [socketId, logs, registrar, assinar],
  );

  return (
    <RealtimeContext.Provider value={valor}>{children}</RealtimeContext.Provider>
  );
}

export function useRealtime(): RealtimeValor {
  const contexto = useContext(RealtimeContext);

  if (!contexto) {
    throw new Error('useRealtime precisa estar dentro de RealtimeProvider');
  }

  return contexto;
}

/**
 * Assina um ou varios eventos enquanto o componente estiver montado.
 *
 * O handler entra por ref para que trocar a funcao a cada render nao refaca a
 * assinatura — e a lista de eventos vira chave estavel pela juncao dos nomes.
 */
export function useEventoRealtime(
  eventos: string | string[],
  handler: (payload: unknown) => void,
): void {
  const { assinar } = useRealtime();
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  const lista = Array.isArray(eventos) ? eventos : [eventos];
  const chave = lista.join('|');

  useEffect(() => {
    const cancelamentos = chave
      .split('|')
      .map((evento) => assinar(evento, (payload) => handlerRef.current(payload)));

    return () => cancelamentos.forEach((cancelar) => cancelar());
  }, [assinar, chave]);
}
