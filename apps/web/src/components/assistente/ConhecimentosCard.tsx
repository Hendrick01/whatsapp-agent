import { useCallback, useEffect, useState } from 'react';
import * as api from '../../lib/api';
import { ApiError } from '../../lib/api';
import type { Conhecimento, TipoDeConhecimento } from '../../types';

export const TIPOS: {
  valor: TipoDeConhecimento;
  rotulo: string;
  exemplo: string;
}[] = [
  {
    valor: 'PERGUNTA',
    rotulo: 'Pergunta frequente',
    exemplo: 'Vocês fazem orçamento pelo WhatsApp?',
  },
  { valor: 'PRODUTO', rotulo: 'Produto', exemplo: 'Vestido longo floral' },
  { valor: 'SERVICO', rotulo: 'Serviço', exemplo: 'Instalação em domicílio' },
  { valor: 'POLITICA', rotulo: 'Regra da casa', exemplo: 'Troca e devolução' },
  { valor: 'OUTRO', rotulo: 'Outro', exemplo: 'Como chegar' },
];

const ROTULO = Object.fromEntries(
  TIPOS.map((t) => [t.valor, t.rotulo]),
) as Record<TipoDeConhecimento, string>;

/** Avisa o card que a base mudou fora dele (o "Ensinar isso"). */
export const CONHECIMENTOS_ALTERADOS = 'secretaria:conhecimentos';

/** Marcas que o rascunho do "Ensinar isso" põe no lugar de dado do cliente. */
export const MARCAS_DE_DADO = /\[(?:nome do cliente|número|e-mail)\]/;

const ORIGEM: Record<Conhecimento['origem'], string | null> = {
  MANUAL: null,
  CORRECAO: 'ensinado na correção',
  FATO_ANTIGO: 'dos fatos antigos',
};

const TITULO_MAXIMO = 80;
/** Texto que sai sozinho vai como está para o cliente: curto. */
const CONTEUDO_PARA_SAIR_SOZINHO = 600;
const CONTEUDO_MAXIMO = 1500;

const semAcento = (texto: string) =>
  texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** "cartão, Pix,  parcelar" vira a lista que a API guarda. */
export const lerPalavrasChave = (texto: string): string[] =>
  texto
    .split(',')
    .map((palavra) => palavra.trim())
    .filter((palavra) => palavra !== '');

/**
 * O que a secretária sabe da empresa (Lote 6). Ela começa sem nada; cada item
 * cadastrado aqui vale a partir da próxima mensagem. Para cada mensagem, só os
 * itens que têm a ver com ela vão ao modelo.
 */
export function ConhecimentosCard() {
  const [itens, setItens] = useState<Conhecimento[]>([]);
  const [busca, setBusca] = useState('');
  const [emEdicao, setEmEdicao] = useState<string | null>(null);
  const [tipo, setTipo] = useState<TipoDeConhecimento>('PERGUNTA');
  const [titulo, setTitulo] = useState('');
  const [conteudo, setConteudo] = useState('');
  const [palavras, setPalavras] = useState('');
  const [respondeSozinha, setRespondeSozinha] = useState(false);
  const [apagando, setApagando] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    try {
      setItens(await api.listarConhecimentos());
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha ao carregar');
    }
  }, []);

  useEffect(() => {
    void carregar();

    const recarregar = () => void carregar();
    window.addEventListener(CONHECIMENTOS_ALTERADOS, recarregar);
    return () =>
      window.removeEventListener(CONHECIMENTOS_ALTERADOS, recarregar);
  }, [carregar]);

  const limpar = () => {
    setEmEdicao(null);
    setTipo('PERGUNTA');
    setTitulo('');
    setConteudo('');
    setPalavras('');
    setRespondeSozinha(false);
  };

  const executar = async (
    acao: () => Promise<unknown>,
    limparDepois = true,
  ) => {
    setErro(null);
    setOcupado(true);

    try {
      await acao();
      if (limparDepois) limpar();
      setApagando(null);
      await carregar();
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha na operação');
    } finally {
      setOcupado(false);
    }
  };

  const salvar = () => {
    const dados = {
      tipo,
      titulo,
      conteudo,
      palavrasChave: lerPalavrasChave(palavras),
      respondeSozinha,
    };

    return executar(() =>
      emEdicao
        ? api.atualizarConhecimento(emEdicao, dados)
        : api.criarConhecimento(dados),
    );
  };

  const procurado = semAcento(busca.trim());
  const visiveis = procurado
    ? itens.filter((item) =>
        semAcento(
          `${item.titulo} ${item.conteudo} ${item.palavrasChave.join(' ')}`,
        ).includes(procurado),
      )
    : itens;
  const exemplo = TIPOS.find((t) => t.valor === tipo)?.exemplo ?? '';
  const longoParaSairSozinho =
    respondeSozinha && conteudo.trim().length > CONTEUDO_PARA_SAIR_SOZINHO;

  return (
    <section className="card conhecimentos">
      <h2>O que a secretária sabe</h2>
      <p className="subtitle">
        Ela começa sem saber nada da empresa. Cadastre o que os clientes mais
        perguntam: produtos, serviços, preços, formas de pagamento, entrega,
        trocas. Vale a partir da próxima mensagem. A cada pergunta, só o que tem
        a ver com ela é mostrado à secretária.
      </p>

      {erro && <p className="erro">{erro}</p>}

      {itens.length > 0 && (
        <>
          <label htmlFor="conhecimento-busca">Procurar</label>
          <input
            id="conhecimento-busca"
            type="search"
            value={busca}
            placeholder="entrega, pix, vestido…"
            onChange={(e) => setBusca(e.target.value)}
          />
          <p className="muted">
            {itens.filter((item) => item.ativo).length} ativos de {itens.length}
            .
          </p>
        </>
      )}

      <ul className="templates">
        {visiveis.map((item) => (
          <li
            key={item.id}
            className={item.ativo ? 'template' : 'template desativado'}
          >
            <div className="template-topo">
              <strong>{item.titulo}</strong>
              <span className="etiqueta">{ROTULO[item.tipo]}</span>
              {ORIGEM[item.origem] && (
                <span className="etiqueta">{ORIGEM[item.origem]}</span>
              )}
              {item.respondeSozinha && (
                <span className="etiqueta">responde sozinha</span>
              )}
              {!item.ativo && <span className="etiqueta">desativado</span>}
            </div>
            <p className="template-texto">{item.conteudo}</p>
            {item.palavrasChave.length > 0 && (
              <p className="muted">Também: {item.palavrasChave.join(', ')}</p>
            )}
            <div className="template-acoes">
              <button
                className="secundario"
                onClick={() => {
                  setEmEdicao(item.id);
                  setTipo(item.tipo);
                  setTitulo(item.titulo);
                  setConteudo(item.conteudo);
                  setPalavras(item.palavrasChave.join(', '));
                  setRespondeSozinha(item.respondeSozinha);
                  setErro(null);
                }}
              >
                Editar {item.titulo}
              </button>
              <button
                className="secundario"
                disabled={ocupado}
                onClick={() =>
                  void executar(
                    () =>
                      api.atualizarConhecimento(item.id, {
                        ativo: !item.ativo,
                      }),
                    false,
                  )
                }
              >
                {item.ativo ? 'Desativar' : 'Ativar'} {item.titulo}
              </button>
              {apagando === item.id ? (
                <button
                  className="perigo"
                  disabled={ocupado}
                  onClick={() =>
                    void executar(() => api.apagarConhecimento(item.id), false)
                  }
                >
                  Confirmar: apagar {item.titulo}
                </button>
              ) : (
                <button
                  className="secundario"
                  onClick={() => setApagando(item.id)}
                >
                  Apagar {item.titulo}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>

      {itens.length === 0 && (
        <p className="subtitle">
          Nada ainda. Bons começos: formas de pagamento, prazo de entrega,
          horário de funcionamento, como chegar e os produtos mais pedidos.
        </p>
      )}
      {itens.length > 0 && visiveis.length === 0 && (
        <p className="muted">Nada com “{busca.trim()}”.</p>
      )}

      <div className="template-edicao">
        <h3>{emEdicao ? 'Editar conhecimento' : 'Novo conhecimento'}</h3>

        <label htmlFor="conhecimento-tipo">Tipo</label>
        <select
          id="conhecimento-tipo"
          value={tipo}
          onChange={(e) => setTipo(e.target.value as TipoDeConhecimento)}
        >
          {TIPOS.map((t) => (
            <option key={t.valor} value={t.valor}>
              {t.rotulo}
            </option>
          ))}
        </select>

        <label htmlFor="conhecimento-titulo">
          {tipo === 'PERGUNTA' ? 'Pergunta' : 'Título'}
        </label>
        <input
          id="conhecimento-titulo"
          value={titulo}
          maxLength={TITULO_MAXIMO}
          placeholder={exemplo}
          onChange={(e) => setTitulo(e.target.value)}
        />

        <label htmlFor="conhecimento-conteudo">
          {tipo === 'PERGUNTA' ? 'Resposta' : 'O que a secretária pode dizer'}
        </label>
        <textarea
          id="conhecimento-conteudo"
          rows={4}
          value={conteudo}
          maxLength={CONTEUDO_MAXIMO}
          onChange={(e) => setConteudo(e.target.value)}
        />
        <span className="muted">
          {conteudo.length}/{CONTEUDO_MAXIMO}
        </span>

        <label htmlFor="conhecimento-palavras">
          Outras palavras que o cliente usa (separe por vírgula)
        </label>
        <input
          id="conhecimento-palavras"
          value={palavras}
          placeholder="cartão, parcelar, pix"
          onChange={(e) => setPalavras(e.target.value)}
        />

        <label className="checkbox">
          <input
            type="checkbox"
            checked={respondeSozinha}
            onChange={(e) => setRespondeSozinha(e.target.checked)}
          />
          Pode responder sozinha: no modo sozinha, quando a pergunta bate com
          este título ou com as palavras acima, este texto sai como está, sem
          esperar a equipe.
        </label>
        {longoParaSairSozinho && (
          <p className="erro">
            Para responder sozinha, o texto vai até {CONTEUDO_PARA_SAIR_SOZINHO}{' '}
            caracteres.
          </p>
        )}

        <div className="template-acoes">
          <button
            disabled={
              ocupado ||
              !titulo.trim() ||
              !conteudo.trim() ||
              longoParaSairSozinho
            }
            onClick={() => void salvar()}
          >
            {emEdicao ? 'Salvar' : 'Adicionar'}
          </button>
          {emEdicao && (
            <button className="secundario" onClick={limpar}>
              Cancelar
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
