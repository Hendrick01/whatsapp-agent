import { HealthCard } from './components/HealthCard';
import { LoginForm } from './components/LoginForm';
import { QueueCard } from './components/QueueCard';
import { UsuariosCard } from './components/UsuariosCard';
import { useAuth } from './contexts/AuthContext';
import { useHealth } from './hooks/useHealth';
import { useRealtime } from './hooks/useRealtime';

export function App() {
  const { usuario, carregando, sair } = useAuth();
  const { health, erro } = useHealth();
  const { socketId, logs, registrar } = useRealtime(Boolean(usuario));

  if (carregando) {
    return <p className="carregando">Carregando…</p>;
  }

  if (!usuario) {
    return <LoginForm />;
  }

  const podeVerEquipe =
    usuario.papel === 'ADMIN' || usuario.papel === 'SUPERVISOR';

  return (
    <div className="container">
      <header className="topo">
        <div>
          <h1>Agente de WhatsApp — Painel</h1>
          <p className="subtitle">
            {usuario.nome} · {usuario.papel}
          </p>
        </div>
        <button className="secundario" onClick={() => void sair()}>
          Sair
        </button>
      </header>

      <HealthCard health={health} erro={erro} />
      {podeVerEquipe && <UsuariosCard />}
      <QueueCard
        socketId={socketId}
        logs={logs}
        registrar={registrar}
        podeTestar={usuario.papel === 'ADMIN'}
      />
    </div>
  );
}
