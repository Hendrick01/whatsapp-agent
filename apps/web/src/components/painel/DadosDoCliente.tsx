import { useEffect, useState } from 'react';
import type { DetalheDaConversa } from '../../types';
import { AgendarConsulta } from '../agenda/AgendarConsulta';

interface Props {
  detalhe: DetalheDaConversa | null;
  aoSalvar: (dados: {
    nome?: string;
    cidade?: string;
    observacoes?: string;
    consentimento?: boolean;
  }) => Promise<void>;
}

function textoDoConsentimento(
  cliente: DetalheDaConversa['cliente'],
): string {
  if (cliente.anonimizadoEm) {
    return `cadastro anonimizado em ${new Date(cliente.anonimizadoEm).toLocaleDateString('pt-BR')}`;
  }

  if (cliente.consentimentoEm) {
    const data = new Date(cliente.consentimentoEm).toLocaleDateString('pt-BR');

    return cliente.consentimentoVersao
      ? `aceito em ${data} (texto versão ${cliente.consentimentoVersao})`
      : `aceito em ${data}`;
  }

  if (cliente.consentimentoRecusadoEm) {
    return `recusado em ${new Date(cliente.consentimentoRecusadoEm).toLocaleDateString('pt-BR')}`;
  }

  return 'pendente';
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
  const [cidade, setCidade] = useState('');
  const [observacoes, setObservacoes] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [salvo, setSalvo] = useState(false);

  useEffect(() => {
    setNome(detalhe?.cliente.nome ?? '');
    setCidade(detalhe?.cliente.cidade ?? '');
    setObservacoes(detalhe?.cliente.observacoes ?? '');
    setSalvo(false);
  }, [
    detalhe?.conversaId,
    detalhe?.cliente.nome,
    detalhe?.cliente.cidade,
    detalhe?.cliente.observacoes,
  ]);

  if (!detalhe) {
    return <aside className="painel-coluna painel-dados" />;
  }

  const { cliente, dentista } = detalhe;

  const salvar = async () => {
    setSalvando(true);
    try {
      await aoSalvar({ nome, cidade, observacoes });
      setSalvo(true);
    } finally {
      setSalvando(false);
    }
  };

  const alterado =
    nome !== (cliente.nome ?? '') ||
    cidade !== (cliente.cidade ?? '') ||
    observacoes !== (cliente.observacoes ?? '');

  return (
    <aside className="painel-coluna painel-dados">
      <h2>Cliente</h2>

      <label htmlFor="cliente-nome">Nome</label>
      <input
        id="cliente-nome"
        value={nome}
        onChange={(evento) => {
          setNome(evento.target.value);
          setSalvo(false);
        }}
      />

      {/* Cidade e digitada pelo atendente: a triagem nao pergunta, e sem ela o
          "leads por cidade" da ETP12 fica so com a estimativa pelo DDD. */}
      <label htmlFor="cliente-cidade">Cidade</label>
      <input
        id="cliente-cidade"
        value={cidade}
        placeholder="Estimada pelo DDD quando vazia"
        onChange={(evento) => {
          setCidade(evento.target.value);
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

        {detalhe.unidade && (
          <>
            <dt>Unidade</dt>
            <dd>{detalhe.unidade.nome}</dd>
          </>
        )}

        <dt>Idade</dt>
        <dd>{cliente.idade ?? '—'}</dd>

        <dt>Assunto</dt>
        <dd>{cliente.tratamento ?? '—'}</dd>

        <dt>Profissional</dt>
        <dd>
          {dentista
            ? `${dentista.nome}${dentista.especialidade ? ` · ${dentista.especialidade}` : ''}`
            : '—'}
        </dd>

        <dt>Status</dt>
        <dd>{rotulosDoFunil[cliente.statusFunil] ?? cliente.statusFunil}</dd>

        <dt>Cliente desde</dt>
        <dd>{new Date(cliente.criadoEm).toLocaleDateString('pt-BR')}</dd>

        {/* Consentimento LGPD (ETP15): o bot pede no inicio da triagem, mas a
            conversa pode ter escalado antes do aceite — dai o registro manual. */}
        <dt>Consentimento</dt>
        <dd>{textoDoConsentimento(cliente)}</dd>
      </dl>

      {!cliente.consentimentoEm && !cliente.anonimizadoEm && (
        <button
          className="secundario"
          disabled={salvando}
          onClick={() => void aoSalvar({ consentimento: true })}
        >
          Registrar consentimento do cliente
        </button>
      )}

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
