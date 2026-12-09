import { useCallback, useEffect, useState } from 'react';
import { useEventoRealtime } from '../../contexts/RealtimeContext';
import {
  criarDentista,
  listarAgenda,
  listarDentistas,
  reagendar,
  registrarStatusDaConsulta,
} from '../../lib/api';
import type {
  AgendamentoDoPainel,
  DentistaPublico,
  StatusAgendamento,
} from '../../types';

export const ROTULOS_DE_STATUS: Record<StatusAgendamento, string> = {
  AGENDADO: 'Agendado',
  CONFIRMADO: 'Confirmado',
  ATENDIDO: 'Compareceu',
  FALTOU: 'Faltou',
  CANCELADO: 'Cancelado',
};

/** Um dia inteiro no fuso do navegador, em ISO, para o filtro da agenda. */
export function limitesDoDia(dia: string): { de: string; ate: string } {
  const inicio = new Date(`${dia}T00:00:00`);
  const fim = new Date(`${dia}T23:59:59`);

  return { de: inicio.toISOString(), ate: fim.toISOString() };
}

export const hojeISO = (): string => {
  const agora = new Date();
  const deslocamento = agora.getTimezoneOffset() * 60000;

  return new Date(agora.getTime() - deslocamento).toISOString().slice(0, 10);
};

const hora = (iso: string): string =>
  new Date(iso).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });

interface Props {
  podeCadastrarDentista: boolean;
  aoAbrirConversa: (conversaId: string) => void;
}

/**
 * Agenda do dia (ETP1).
 *
 * O fluxo central do plano termina em "paciente compareceu?", e e aqui que essa
 * resposta e registrada — cada botao de desfecho tambem reposiciona o paciente
 * no kanban, sem o atendente precisar lembrar de fazer as duas coisas.
 */
export function Agenda({ podeCadastrarDentista, aoAbrirConversa }: Props) {
  const [dia, setDia] = useState(hojeISO());
  const [dentistaId, setDentistaId] = useState('');
  const [agendamentos, setAgendamentos] = useState<AgendamentoDoPainel[]>([]);
  const [dentistas, setDentistas] = useState<DentistaPublico[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [novoDentista, setNovoDentista] = useState('');

  const carregar = useCallback(
    async (limparErro = true) => {
      try {
        const { de, ate } = limitesDoDia(dia);
        const [agenda, equipe] = await Promise.all([
          listarAgenda({ de, ate, dentistaId: dentistaId || undefined }),
          listarDentistas(),
        ]);

        setAgendamentos(agenda);
        setDentistas(equipe);
        if (limparErro) setErro(null);
      } catch (falha) {
        setErro(falha instanceof Error ? falha.message : 'Falha ao carregar');
      } finally {
        setCarregando(false);
      }
    },
    [dia, dentistaId],
  );

  useEffect(() => {
    void carregar();
  }, [carregar]);

  useEventoRealtime('agenda:atualizada', () => void carregar());

  const executar = async (acao: () => Promise<unknown>) => {
    setErro(null);
    let recusou = false;

    try {
      await acao();
    } catch (falha) {
      recusou = true;
      setErro(falha instanceof Error ? falha.message : 'Falha na operação');
    } finally {
      await carregar(!recusou);
    }
  };

  const adiarUmaSemana = (agendamento: AgendamentoDoPainel) => {
    const novo = new Date(agendamento.inicioEm);
    novo.setDate(novo.getDate() + 7);

    return executar(() =>
      reagendar(agendamento.id, { inicioEm: novo.toISOString() }),
    );
  };

  return (
    <div className="agenda">
      <div className="agenda-topo">
        <label htmlFor="agenda-dia">Dia</label>
        <input
          id="agenda-dia"
          type="date"
          value={dia}
          onChange={(evento) => setDia(evento.target.value)}
        />

        <label htmlFor="agenda-dentista">Profissional</label>
        <select
          id="agenda-dentista"
          value={dentistaId}
          onChange={(evento) => setDentistaId(evento.target.value)}
        >
          <option value="">Todos</option>
          {dentistas.map((dentista) => (
            <option key={dentista.id} value={dentista.id}>
              {dentista.nome}
            </option>
          ))}
        </select>

        {erro && <span className="erro">{erro}</span>}
      </div>

      {carregando ? (
        <p className="vazio">Carregando…</p>
      ) : agendamentos.length === 0 ? (
        <p className="vazio">Nenhum horário marcado nesse dia.</p>
      ) : (
        <ul className="agenda-lista">
          {agendamentos.map((agendamento) => (
            <li key={agendamento.id} className="agenda-item">
              <div className="agenda-hora">
                <strong>{hora(agendamento.inicioEm)}</strong>
                <span className="tempo">{agendamento.duracaoMinutos} min</span>
              </div>

              <div className="agenda-dados">
                <strong>
                  {agendamento.cliente.nome ?? agendamento.cliente.telefone}
                </strong>
                <p className="item-previa">
                  {agendamento.procedimento ?? 'Sem serviço informado'}
                  {agendamento.dentista && ` · ${agendamento.dentista.nome}`}
                </p>
              </div>

              <span className={`etiqueta ${agendamento.status.toLowerCase()}`}>
                {ROTULOS_DE_STATUS[agendamento.status]}
              </span>

              <div className="agenda-acoes">
                <button
                  className="primario pequeno"
                  onClick={() =>
                    void executar(() =>
                      registrarStatusDaConsulta(agendamento.id, 'ATENDIDO'),
                    )
                  }
                >
                  Compareceu
                </button>
                <button
                  className="secundario pequeno"
                  onClick={() =>
                    void executar(() =>
                      registrarStatusDaConsulta(agendamento.id, 'FALTOU'),
                    )
                  }
                >
                  Faltou
                </button>
                <button
                  className="secundario pequeno"
                  onClick={() => void adiarUmaSemana(agendamento)}
                >
                  +1 semana
                </button>
                {agendamento.conversaId && (
                  <button
                    className="secundario pequeno"
                    onClick={() =>
                      aoAbrirConversa(agendamento.conversaId as string)
                    }
                  >
                    Abrir
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {podeCadastrarDentista && (
        <form
          className="agenda-dentistas"
          onSubmit={(evento) => {
            evento.preventDefault();
            const nome = novoDentista.trim();

            if (!nome) return;

            void executar(async () => {
              await criarDentista({ nome });
              setNovoDentista('');
            });
          }}
        >
          <label htmlFor="novo-dentista">Cadastrar profissional</label>
          <input
            id="novo-dentista"
            placeholder="Nome do profissional"
            value={novoDentista}
            onChange={(evento) => setNovoDentista(evento.target.value)}
          />
          <button className="secundario pequeno" type="submit">
            Adicionar
          </button>
        </form>
      )}
    </div>
  );
}
