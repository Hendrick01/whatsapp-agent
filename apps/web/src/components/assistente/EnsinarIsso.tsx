import { useState } from 'react';
import * as api from '../../lib/api';
import { ApiError } from '../../lib/api';
import type { RascunhoDeConhecimento, TipoDeConhecimento } from '../../types';
import {
  CONHECIMENTOS_ALTERADOS,
  lerPalavrasChave,
  MARCAS_DE_DADO,
  TIPOS,
} from './ConhecimentosCard';

interface Props {
  sugestaoId: string;
  aoEnsinar: (conhecimentoId: string) => void;
}

/**
 * "Ensinar isso" (Lote 6): a resposta que a equipe deu vira um conhecimento.
 * O rascunho chega sem o nome, o telefone e o e-mail do cliente, marcados
 * entre colchetes; só salva depois que alguém troca ou apaga as marcas.
 */
export function EnsinarIsso({ sugestaoId, aoEnsinar }: Props) {
  const [rascunho, setRascunho] = useState<RascunhoDeConhecimento | null>(null);
  const [tipo, setTipo] = useState<TipoDeConhecimento>('PERGUNTA');
  const [titulo, setTitulo] = useState('');
  const [conteudo, setConteudo] = useState('');
  const [palavras, setPalavras] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const abrir = async () => {
    setErro(null);
    setOcupado(true);

    try {
      const novo = await api.rascunhoDeConhecimento(sugestaoId);
      setRascunho(novo);
      setTipo(novo.tipo);
      setTitulo(novo.titulo);
      setConteudo(novo.conteudo);
      setPalavras(novo.palavrasChave.join(', '));
    } catch (causa) {
      setErro(
        causa instanceof ApiError
          ? causa.message
          : 'Falha ao montar o rascunho',
      );
    } finally {
      setOcupado(false);
    }
  };

  const salvar = async () => {
    setErro(null);
    setOcupado(true);

    try {
      const criado = await api.criarConhecimento({
        tipo,
        titulo,
        conteudo,
        palavrasChave: lerPalavrasChave(palavras),
        sugestaoId,
      });
      setRascunho(null);
      window.dispatchEvent(new Event(CONHECIMENTOS_ALTERADOS));
      aoEnsinar(criado.id);
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha ao salvar');
    } finally {
      setOcupado(false);
    }
  };

  if (!rascunho) {
    return (
      <>
        <button
          type="button"
          className="secundario"
          disabled={ocupado}
          onClick={() => void abrir()}
        >
          Ensinar isso
        </button>
        {erro && <p className="erro">{erro}</p>}
      </>
    );
  }

  const comMarca = MARCAS_DE_DADO.test(`${titulo} ${conteudo} ${palavras}`);
  const id = (campo: string) => `ensinar-${sugestaoId}-${campo}`;

  return (
    <div className="template-edicao">
      <h4>Ensinar à secretária</h4>
      <p className="muted">
        Revise antes de salvar: o que fica aqui vale para todos os clientes.
      </p>
      {rascunho.avisos.map((aviso) => (
        <p key={aviso} className="aviso">
          {aviso}
        </p>
      ))}

      <label htmlFor={id('tipo')}>Tipo</label>
      <select
        id={id('tipo')}
        value={tipo}
        onChange={(e) => setTipo(e.target.value as TipoDeConhecimento)}
      >
        {TIPOS.map((t) => (
          <option key={t.valor} value={t.valor}>
            {t.rotulo}
          </option>
        ))}
      </select>

      <label htmlFor={id('titulo')}>
        {tipo === 'PERGUNTA' ? 'Pergunta' : 'Título'}
      </label>
      <input
        id={id('titulo')}
        value={titulo}
        maxLength={80}
        onChange={(e) => setTitulo(e.target.value)}
      />

      <label htmlFor={id('conteudo')}>
        {tipo === 'PERGUNTA' ? 'Resposta' : 'O que a secretária pode dizer'}
      </label>
      <textarea
        id={id('conteudo')}
        rows={3}
        value={conteudo}
        maxLength={1500}
        onChange={(e) => setConteudo(e.target.value)}
      />

      <label htmlFor={id('palavras')}>
        Outras palavras que o cliente usa (separe por vírgula)
      </label>
      <input
        id={id('palavras')}
        value={palavras}
        onChange={(e) => setPalavras(e.target.value)}
      />

      {comMarca && (
        <p className="erro">
          Troque ou apague as marcas entre colchetes antes de salvar.
        </p>
      )}
      {erro && <p className="erro">{erro}</p>}

      <div className="template-acoes">
        <button
          type="button"
          disabled={ocupado || comMarca || !titulo.trim() || !conteudo.trim()}
          onClick={() => void salvar()}
        >
          Salvar no que ela sabe
        </button>
        <button
          type="button"
          className="secundario"
          onClick={() => setRascunho(null)}
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}
