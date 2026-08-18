import { useEffect, useState } from 'react';
import type { DetalheDaConversa } from '../../types';
import { AgendarConsulta } from '../agenda/AgendarConsulta';

interface Props {
  detalhe: DetalheDaConversa | null;
  aoSalvar: (dados: { nome?: string; observacoes?: string }) => Promise<void>;
}

const rotulosDoFunil: Record<string, string> = {
  NOVO_LEAD: 'Novo lead',
  EM_ATENDIMENTO: 'Em atendimento',
  ORCAMENTO: 'Orçamento',
  AGENDADO: 'Agendado',
  CONCLUIDO: 'Concluído',
  FALTOU: 'Faltou',
  PERDIDO: 'Perdido',
};

/**
 * Coluna 3 da ETP6: telefone, origem, dentista, status e observacoes.
 *
 * Telefone e origem sao leitura: um vem da Meta, o outro e a atribuicao que
 * sustenta o ROI da ETP12. O que o atendente edita e o que ele mesmo apura.
 */
export function DadosDoCliente({ detalhe, aoSalvar }: Props) {
  const [nome, setNome] = useState('');
  const [observacoes, setObservacoes] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [salvo, setSalvo] = useState(false);

  useEffect(() => {
    setNome(detalhe?.cliente.nome ?? '');
    setObservacoes(detalhe?.cliente.observacoes ?? '');
    setSalvo(false);
  }, [detalhe?.conversaId, detalhe?.cliente.nome, detalhe?.cliente.observacoes]);

  if (!detalhe) {
    return <aside className="painel-coluna painel-dados" />;
  }

  const { cliente, dentista } = detalhe;

  const salvar = async () => {
    setSalvando(true);
    try {
      await aoSalvar({ nome, observacoes });
      setSalvo(true);
    } finally {
      setSalvando(false);
    }
  };

  const alterado =
    nome !== (cliente.nome ?? '') || observacoes !== (cliente.observacoes ?? '');

  return (
    <aside className="painel-coluna painel-dados">
      <h2>Paciente</h2>

      <label htmlFor="cliente-nome">Nome</label>
      <input
        id="cliente-nome"
        value={nome}
        onChange={(evento) => {
          setNome(evento.target.value);
          setSalvo(false);
        }}
      />

      <dl className="dados">
        <dt>Telefone</dt>
        <dd>{cliente.telefone}</dd>

        <dt>Origem</dt>
        <dd>
          {cliente.origem}
          {cliente.campanha && ` · ${cliente.campanha}`}
        </dd>

        <dt>Idade</dt>
        <dd>{cliente.idade ?? '—'}</dd>

        <dt>Tratamento</dt>
        <dd>{cliente.tratamento ?? '—'}</dd>

        <dt>Dentista</dt>
        <dd>
          {dentista
            ? `${dentista.nome}${dentista.especialidade ? ` · ${dentista.especialidade}` : ''}`
            : '—'}
        </dd>

        <dt>Status</dt>
        <dd>{rotulosDoFunil[cliente.statusFunil] ?? cliente.statusFunil}</dd>

        <dt>Cliente desde</dt>
        <dd>{new Date(cliente.criadoEm).toLocaleDateString('pt-BR')}</dd>
      </dl>

      <label htmlFor="cliente-observacoes">Observações</label>
      <textarea
        id="cliente-observacoes"
        rows={5}
        placeholder="Anotações do atendimento…"
        value={observacoes}
        onChange={(evento) => {
          setObservacoes(evento.target.value);
          setSalvo(false);
        }}
      />

      <button
        className="secundario"
        onClick={() => void salvar()}
        disabled={salvando || !alterado}
      >
        {salvando ? 'Salvando…' : salvo ? 'Salvo' : 'Salvar'}
      </button>

      <AgendarConsulta
        clienteId={cliente.id}
        conversaId={detalhe.conversaId}
        tratamento={cliente.tratamento}
      />
    </aside>
  );
}
