import { useState } from 'react';
import { Agenda } from './components/agenda/Agenda';
import { AutomacoesCard } from './components/AutomacoesCard';
import { HealthCard } from './components/HealthCard';
import { Kanban } from './components/kanban/Kanban';
import { LoginForm } from './components/LoginForm';
import { PainelConversas } from './components/painel/PainelConversas';
import { Presenca } from './components/painel/Presenca';
import { QueueCard } from './components/QueueCard';
import { UsuariosCard } from './components/UsuariosCard';
import { useAuth } from './contexts/AuthContext';
import { RealtimeProvider, useRealtime } from './contexts/RealtimeContext';
import { useHealth } from './hooks/useHealth';

type Aba = 'conversas' | 'kanban' | 'agenda' | 'diagnostico';

export function App() {
  const { usuario, carregando } = useAuth();

  if (carregando) {
    return <p className="carregando">Carregando…</p>;
  }

  if (!usuario) {
    return <LoginForm />;
  }

  return (
    <RealtimeProvider ativo>
      <Painel />
    </RealtimeProvider>
  );
}

function Painel() {
  const { usuario, sair } = useAuth();
  // Dentista nao atende no WhatsApp: para ele a agenda e a tela inicial (ETP1).
  const [aba, setAba] = useState<Aba>(
    usuario?.papel === 'DENTISTA' ? 'agenda' : 'conversas',
  );
  const [conversaDoKanban, setConversaDoKanban] = useState<string | null>(null);

  if (!usuario) return null;

  // Dentista nao atende no WhatsApp (ETP8): so o diagnostico faz sentido.
  const atende = usuario.papel !== 'DENTISTA';

  return (
    <div className={aba === 'conversas' && atende ? 'app largo' : 'app'}>
      <header className="topo">
        <div>
          <h1>Agente de WhatsApp</h1>
          <p className="subtitle">
            {usuario.nome} · {usuario.papel}
          </p>
        </div>

        <nav className="menu">
          {atende && (
            <>
              <button
                className={aba === 'conversas' ? 'aba ativa' : 'aba'}
                onClick={() => setAba('conversas')}
              >
                Conversas
              </button>
              <button
                className={aba === 'kanban' ? 'aba ativa' : 'aba'}
                onClick={() => setAba('kanban')}
              >
                Kanban
              </button>
            </>
          )}
          <button
            className={aba === 'agenda' ? 'aba ativa' : 'aba'}
            onClick={() => setAba('agenda')}
          >
            Agenda
          </button>
          <button
            className={aba === 'diagnostico' ? 'aba ativa' : 'aba'}
            onClick={() => setAba('diagnostico')}
          >
            Diagnóstico
          </button>
          {atende && <Presenca />}
          <button className="secundario" onClick={() => void sair()}>
            Sair
          </button>
        </nav>
      </header>

      {atende && aba === 'conversas' && (
        <PainelConversas
          usuarioId={usuario.id}
          conversaInicial={conversaDoKanban}
        />
      )}

      {atende && aba === 'kanban' && (
        <Kanban
          aoAbrirConversa={(conversaId) => {
            // Abrir pelo quadro leva para o atendimento com a conversa aberta.
            setConversaDoKanban(conversaId);
            setAba('conversas');
          }}
        />
      )}

      {aba === 'agenda' && (
        <Agenda
          podeCadastrarDentista={
            usuario.papel === 'ADMIN' || usuario.papel === 'SUPERVISOR'
          }
          aoAbrirConversa={(conversaId) => {
            setConversaDoKanban(conversaId);
            setAba('conversas');
          }}
        />
      )}

      {(aba === 'diagnostico' || (!atende && aba !== 'agenda')) && <Diagnostico />}
    </div>
  );
}

function Diagnostico() {
  const { usuario } = useAuth();
  const { health, erro } = useHealth();
  const { socketId, logs, registrar } = useRealtime();

  const podeVerEquipe =
    usuario?.papel === 'ADMIN' || usuario?.papel === 'SUPERVISOR';

  return (
    <div className="container">
      <HealthCard health={health} erro={erro} />
      <AutomacoesCard />
      {podeVerEquipe && <UsuariosCard />}
      <QueueCard
        socketId={socketId}
        logs={logs}
        registrar={registrar}
        podeTestar={usuario?.papel === 'ADMIN'}
      />
    </div>
  );
}
