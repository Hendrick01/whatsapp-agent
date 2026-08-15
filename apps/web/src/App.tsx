import { HealthCard } from './components/HealthCard';
import { QueueCard } from './components/QueueCard';
import { useHealth } from './hooks/useHealth';
import { useRealtime } from './hooks/useRealtime';

export function App() {
  const { health, erro } = useHealth();
  const { socketId, logs, registrar } = useRealtime();

  return (
    <div className="container">
      <h1>Agente de WhatsApp — Painel</h1>
      <p className="subtitle">
        Fase 1: infraestrutura. Esta tela existe para provar que API, Postgres,
        Redis, fila e tempo real estao no ar.
      </p>

      <HealthCard health={health} erro={erro} />
      <QueueCard socketId={socketId} logs={logs} registrar={registrar} />
    </div>
  );
}
