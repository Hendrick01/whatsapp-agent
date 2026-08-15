import { useState } from 'react';
import { apiFetch } from '../lib/api';
import type { LogEntry } from '../types';
import { StatusLine } from './StatusLine';

interface QueueCardProps {
  socketId: string | null;
  logs: LogEntry[];
  registrar: (evento: string, detalhe: unknown) => void;
  podeTestar: boolean;
}

export function QueueCard({
  socketId,
  logs,
  registrar,
  podeTestar,
}: QueueCardProps) {
  const [enviando, setEnviando] = useState(false);

  const dispararPing = async () => {
    setEnviando(true);
    try {
      const resultado = await apiFetch('/api/system/queue-ping', {
        method: 'POST',
        body: JSON.stringify({ origem: 'painel' }),
      });
      registrar('queue-ping enfileirado', resultado);
    } catch (causa) {
      registrar('queue-ping falhou', String(causa));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <section className="card">
      <h2>Tempo real e fila</h2>

      <StatusLine
        rotulo="Socket.io"
        estado={socketId ? 'up' : 'down'}
        valor={socketId ?? 'desconectado'}
      />

      <p className="muted explicacao">
        O botao abaixo enfileira um job no BullMQ. O worker processa e devolve o
        resultado por Socket.io — o caminho completo HTTP → Redis → worker →
        painel.
      </p>

      <button onClick={dispararPing} disabled={enviando || !podeTestar}>
        {enviando ? 'Enfileirando…' : 'Testar fila'}
      </button>
      {!podeTestar && (
        <span className="muted ao-lado">Disponivel apenas para ADMIN</span>
      )}

      <ul className="log">
        {logs.map((entrada) => (
          <li key={entrada.id}>
            <strong>
              [{entrada.em}] {entrada.evento}
            </strong>{' '}
            {entrada.detalhe}
          </li>
        ))}
      </ul>
    </section>
  );
}
