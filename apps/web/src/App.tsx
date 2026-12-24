import { useState } from 'react';
import { Agenda } from './components/agenda/Agenda';
import { Dashboard } from './components/dashboard/Dashboard';
import { AutomacoesCard } from './components/AutomacoesCard';
import { BotaoTema } from './components/BotaoTema';
import { HealthCard } from './components/HealthCard';
import { Kanban } from './components/kanban/Kanban';
import { Lgpd } from './components/lgpd/Lgpd';
import { Plataforma } from './components/plataforma/Plataforma';
import { LoginForm } from './components/LoginForm';
import { Avisos } from './components/painel/Avisos';
import { AvisoLadoALado } from './components/painel/AvisoLadoALado';
import { FaixaDeAviso } from './components/painel/FaixaDeAviso';
import { PainelConversas } from './components/painel/PainelConversas';
import { Presenca } from './components/painel/Presenca';
import { QueueCard } from './components/QueueCard';
import { ConfiguracaoDaClinica } from './components/clinica/ConfiguracaoDaClinica';
import { Seguranca } from './components/seguranca/Seguranca';
import { TrocarSenha } from './components/seguranca/TrocarSenha';
import { RespostasRapidasCard } from './components/respostas/RespostasRapidasCard';
import { UnidadesCard } from './components/unidades/UnidadesCard';
import { RoteiroDoBotCard } from './components/roteiro/RoteiroDoBotCard';
import { AssistenteCard } from './components/assistente/AssistenteCard';
import { ConhecimentosCard } from './components/assistente/ConhecimentosCard';
import { EnsinamentosCard } from './components/assistente/EnsinamentosCard';
import { TesteDaSecretariaCard } from './components/assistente/TesteDaSecretariaCard';
import { QrCard } from './components/divulgacao/QrCard';
import { TemplatesCard } from './components/templates/TemplatesCard';
import { UsuariosCard } from './components/UsuariosCard';
import { useAuth } from './contexts/AuthContext';
import {
  NotificacoesProvider,
  useNotificacoes,
} from './contexts/NotificacoesContext';
import { RealtimeProvider, useRealtime } from './contexts/RealtimeContext';
import { useHealth } from './hooks/useHealth';
import { ROTULO_DO_PAPEL } from './lib/papeis';

type Aba =
  | 'conversas'
  | 'kanban'
  | 'agenda'
  | 'dashboard'
  | 'lgpd'
  | 'plataforma'
  | 'diagnostico';

export function App() {
  const { usuario, carregando, recarregarPerfil } = useAuth();

  if (carregando) {
    return <p className="carregando">Carregando…</p>;
  }

  if (!usuario) {
    return (
      <>
        <BotaoTema className="tema-canto" />
        <LoginForm />
      </>
    );
  }

  // Sessao restrita: o token existe, mas so abre a rota que resolve a pendencia
  // — mostrar o painel exibiria uma tela cheia de erro 403. Senha temporaria
  // (Fase 14.5) vem antes do 2FA porque e a que bloqueia primeiro no servidor.
  if (usuario.deveTrocarSenha || usuario.precisa2fa) {
    return (
      <div className="app">
        <header className="topo">
          <div>
            <h1>Agente de WhatsApp</h1>
            <p className="subtitle">
              {usuario.nome} · {ROTULO_DO_PAPEL[usuario.papel]}
            </p>
          </div>
          <BotaoTema />
        </header>
        <div className="container">
          {usuario.deveTrocarSenha ? (
            <TrocarSenha obrigatoria />
          ) : (
            <Seguranca bloqueante />
          )}
        </div>
      </div>
    );
  }

  return (
    <RealtimeProvider ativo aoRenovar={recarregarPerfil}>
      {/* Dentista fica de fora dos avisos: nao entra na fila nem responde no
          WhatsApp, entao contador e som nao teriam o que dizer a ele (ETP13). */}
      <NotificacoesProvider
        usuarioId={usuario.id}
        papel={usuario.papel}
        ativo={usuario.papel !== 'DENTISTA'}
      >
        {/* Com a função trocada no meio do uso (Lote 16), a aba aberta pode não
            existir mais: o painel recomeça na inicial da função nova. */}
        <Painel key={usuario.papel} />
      </NotificacoesProvider>
    </RealtimeProvider>
  );
}

function Painel() {
  const { usuario, sair } = useAuth();
  const { resumo } = useNotificacoes();
  // Dentista nao atende no WhatsApp: para ele a agenda e a tela inicial (ETP1).
  const [aba, setAba] = useState<Aba>(
    usuario?.papel === 'DENTISTA' ? 'agenda' : 'conversas',
  );
  const [conversaDoKanban, setConversaDoKanban] = useState<string | null>(null);

  if (!usuario) return null;

  // Dentista nao atende no WhatsApp (ETP8): so o diagnostico faz sentido.
  const atende = usuario.papel !== 'DENTISTA';
  // Dashboard junta receita e desempenho por pessoa: informacao de gestao (ETP12).
  const supervisiona =
    usuario.papel === 'ADMIN' || usuario.papel === 'SUPERVISOR';

  return (
    <div className={aba === 'conversas' && atende ? 'app largo' : 'app'}>
      <header className="topo">
        <div>
          <h1>Agente de WhatsApp</h1>
          <p className="subtitle">
            {usuario.nome} · {ROTULO_DO_PAPEL[usuario.papel]}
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
                {resumo.pendentes > 0 && (
                  <span className="badge">{resumo.pendentes}</span>
                )}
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
          {supervisiona && (
            <button
              className={aba === 'dashboard' ? 'aba ativa' : 'aba'}
              onClick={() => setAba('dashboard')}
            >
              Dashboard
            </button>
          )}
          {usuario.papel === 'ADMIN' && (
            <button
              className={aba === 'lgpd' ? 'aba ativa' : 'aba'}
              onClick={() => setAba('lgpd')}
            >
              LGPD
            </button>
          )}
          {usuario.operador && (
            <button
              className={aba === 'plataforma' ? 'aba ativa' : 'aba'}
              onClick={() => setAba('plataforma')}
            >
              Plataforma
            </button>
          )}
          <button
            className={aba === 'diagnostico' ? 'aba ativa' : 'aba'}
            onClick={() => setAba('diagnostico')}
          >
            Diagnóstico
          </button>
          {atende && <Avisos />}
          {atende && <Presenca />}
          <BotaoTema />
          <button className="secundario" onClick={() => void sair()}>
            Sair
          </button>
        </nav>
      </header>

      <AvisoLadoALado />

      {atende && (
        <FaixaDeAviso
          aoAbrirConversa={(conversaId) => {
            setConversaDoKanban(conversaId);
            setAba('conversas');
          }}
        />
      )}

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

      {supervisiona && aba === 'dashboard' && <Dashboard />}

      {usuario.papel === 'ADMIN' && aba === 'lgpd' && <Lgpd />}

      {usuario.operador && aba === 'plataforma' && (
        <Plataforma clinicaDoOperador={usuario.clinicaId} />
      )}

      {(aba === 'diagnostico' ||
        (!atende &&
          aba !== 'agenda' &&
          aba !== 'dashboard' &&
          aba !== 'lgpd' &&
          aba !== 'plataforma')) && (
        <Diagnostico />
      )}
    </div>
  );
}

function Diagnostico() {
  const { usuario, recarregarPerfil } = useAuth();
  const { health, erro } = useHealth();
  const { socketId, logs, registrar } = useRealtime();

  const podeVerEquipe =
    usuario?.papel === 'ADMIN' || usuario?.papel === 'SUPERVISOR';

  return (
    <div className="container">
      <HealthCard health={health} erro={erro} />
      {/* Verificacao em duas etapas fica aqui porque e configuracao da propria
          conta, disponivel a qualquer papel — nao so a quem e obrigado. */}
      <Seguranca />
      <TrocarSenha />
      {podeVerEquipe && (
        <ConfiguracaoDaClinica ehAdmin={usuario?.papel === 'ADMIN'} />
      )}
      {/* Logo abaixo do card Clínica: horário e feriados decidem quando o bot
          fala, e o roteiro decide o que ele fala (Lote 3). */}
      {podeVerEquipe && <RoteiroDoBotCard />}
      {podeVerEquipe && <AssistenteCard />}
      {podeVerEquipe && <ConhecimentosCard />}
      {podeVerEquipe && <EnsinamentosCard />}
      {podeVerEquipe && <TesteDaSecretariaCard />}
      {podeVerEquipe && <QrCard />}
      <AutomacoesCard />
      {/* Templates ficam ao lado das automacoes porque sao o mesmo assunto: o
          que o sistema envia em nome da clinica. Sem template aprovado, tres
          das quatro regras da ETP14 nao disparam. */}
      {podeVerEquipe && <TemplatesCard />}
      {podeVerEquipe && <RespostasRapidasCard />}
      {/* Unidades antes da Equipe: e na Equipe que cada pessoa e ligada a
          uma unidade (Lote 5). */}
      {podeVerEquipe && <UnidadesCard ehAdmin={usuario?.papel === 'ADMIN'} />}
      {podeVerEquipe && (
        <UsuariosCard
          ehAdmin={usuario?.papel === 'ADMIN'}
          meuId={usuario?.id}
          aoMudarMeuCadastro={() => void recarregarPerfil().catch(() => {})}
        />
      )}
      <QueueCard
        socketId={socketId}
        logs={logs}
        registrar={registrar}
        podeTestar={usuario?.papel === 'ADMIN'}
      />
    </div>
  );
}
