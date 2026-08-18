import { useEffect, useState } from 'react';
import { criarAgendamento, listarAgenda, listarDentistas } from '../../lib/api';
import type { AgendamentoDoPainel, DentistaPublico } from '../../types';

interface Props {
  clienteId: string;
  conversaId: string;
  /** Procedimento sugerido: o tratamento que a triagem ja registrou (ETP11). */
  tratamento: string | null;
}

const hora = (iso: string): string =>
  new Date(iso).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

/**
 * Marcacao de consulta a partir da conversa (ETP1).
 *
 * Fica na coluna direita do painel porque e ali que o atendente esta quando
 * combina o horario com o paciente — abrir outra tela no meio da conversa seria
 * perder o fio.
 */
export function AgendarConsulta({ clienteId, conversaId, tratamento }: Props) {
  const [aberto, setAberto] = useState(false);
  const [dentistas, setDentistas] = useState<DentistaPublico[]>([]);
  const [marcados, setMarcados] = useState<AgendamentoDoPainel[]>([]);
  const [quando, setQuando] = useState('');
  const [dentistaId, setDentistaId] = useState('');
  const [procedimento, setProcedimento] = useState(tratamento ?? '');
  const [valor, setValor] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    setProcedimento(tratamento ?? '');
    setErro(null);
    void listarAgenda({ clienteId }).then(setMarcados).catch(() => undefined);
  }, [clienteId, tratamento]);

  useEffect(() => {
    if (!aberto) return;

    void listarDentistas().then(setDentistas).catch(() => undefined);
  }, [aberto]);

  const proximas = marcados.filter(
    (agendamento) =>
      agendamento.status === 'AGENDADO' || agendamento.status === 'CONFIRMADO',
  );

  const marcar = async () => {
    if (!quando) return;

    setSalvando(true);
    setErro(null);

    try {
      const criado = await criarAgendamento({
        clienteId,
        conversaId,
        // O input datetime-local devolve horario local sem fuso; o Date resolve.
        inicioEm: new Date(quando).toISOString(),
        dentistaId: dentistaId || undefined,
        procedimento: procedimento.trim() || undefined,
        // Valor entra ja na marcacao, mas so vira receita quando a consulta for
        // marcada como atendida (ETP12).
        valor: valor.trim() ? Number(valor.replace(',', '.')) : undefined,
      });

      setMarcados((atuais) => [...atuais, criado]);
      setQuando('');
      setValor('');
      setAberto(false);
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : 'Falha ao agendar');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <section className="agendar">
      <h2>Consultas</h2>

      {proximas.length > 0 ? (
        <ul className="agendar-lista">
          {proximas.map((agendamento) => (
            <li key={agendamento.id}>
              {hora(agendamento.inicioEm)}
              {agendamento.dentista && ` · ${agendamento.dentista.nome}`}
            </li>
          ))}
        </ul>
      ) : (
        <p className="item-previa">Nenhuma consulta marcada.</p>
      )}

      {aberto ? (
        <div className="agendar-form">
          <label htmlFor="agendar-quando">Data e hora</label>
          <input
            id="agendar-quando"
            type="datetime-local"
            value={quando}
            onChange={(evento) => setQuando(evento.target.value)}
          />

          <label htmlFor="agendar-dentista">Dentista</label>
          <select
            id="agendar-dentista"
            value={dentistaId}
            onChange={(evento) => setDentistaId(evento.target.value)}
          >
            <option value="">A definir</option>
            {dentistas.map((dentista) => (
              <option key={dentista.id} value={dentista.id}>
                {dentista.nome}
              </option>
            ))}
          </select>

          <label htmlFor="agendar-procedimento">Procedimento</label>
          <input
            id="agendar-procedimento"
            value={procedimento}
            onChange={(evento) => setProcedimento(evento.target.value)}
          />

          <label htmlFor="agendar-valor">Valor (R$)</label>
          <input
            id="agendar-valor"
            inputMode="decimal"
            placeholder="Opcional"
            value={valor}
            onChange={(evento) => setValor(evento.target.value)}
          />

          {erro && <p className="erro">{erro}</p>}

          <div className="agendar-acoes">
            <button
              className="primario pequeno"
              onClick={() => void marcar()}
              disabled={!quando || salvando}
            >
              {salvando ? 'Marcando…' : 'Marcar'}
            </button>
            <button
              className="secundario pequeno"
              onClick={() => setAberto(false)}
            >
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        <button className="secundario pequeno" onClick={() => setAberto(true)}>
          Agendar consulta
        </button>
      )}
    </section>
  );
}
