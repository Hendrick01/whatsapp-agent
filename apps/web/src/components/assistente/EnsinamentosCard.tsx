import { useCallback, useEffect, useState } from 'react';
import * as api from '../../lib/api';
import { ApiError } from '../../lib/api';
import type { Ensinamento } from '../../types';

const ENSINAMENTO_MAXIMO = 300;
const ENSINAMENTOS_ATIVOS = 20;

const EXEMPLOS = [
  'Pergunte o nome do cliente antes de passar qualquer valor.',
  'Não ofereça desconto; se pedirem, diga que a equipe avalia.',
  'Quando perguntarem de entrega, pergunte o bairro.',
];

/**
 * Como a equipe quer que a secretária atenda (Lote 6). Diferente do que ela
 * sabe, todo ensinamento ativo vale em toda conversa, por isso são frases
 * curtas e há um teto de ativos.
 */
export function EnsinamentosCard() {
  const [itens, setItens] = useState<Ensinamento[]>([]);
  const [emEdicao, setEmEdicao] = useState<string | null>(null);
  const [texto, setTexto] = useState('');
  const [apagando, setApagando] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    try {
      setItens(await api.listarEnsinamentos());
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha ao carregar');
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const limpar = () => {
    setEmEdicao(null);
    setTexto('');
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

  const ativos = itens.filter((item) => item.ativo).length;

  return (
    <section className="card ensinamentos">
      <h2>Como ela deve atender</h2>
      <p className="subtitle">
        Ensinamentos valem em toda conversa: o jeito de conduzir, o que
        perguntar, o que evitar. Uma frase por ensinamento. Eles não liberam o
        que a secretária nunca faz: fechar venda, confirmar pagamento ou
        orientar sobre saúde.
      </p>

      {erro && <p className="erro">{erro}</p>}

      {itens.length > 0 && (
        <p className="muted">
          {ativos} de {ENSINAMENTOS_ATIVOS} ativos.
        </p>
      )}

      <ul className="templates">
        {itens.map((item) => (
          <li
            key={item.id}
            className={item.ativo ? 'template' : 'template desativado'}
          >
            <p className="template-texto">{item.texto}</p>
            {!item.ativo && <span className="etiqueta">desativado</span>}
            <div className="template-acoes">
              <button
                className="secundario"
                aria-label={`Editar: ${item.texto}`}
                onClick={() => {
                  setEmEdicao(item.id);
                  setTexto(item.texto);
                  setErro(null);
                }}
              >
                Editar
              </button>
              <button
                className="secundario"
                aria-label={`${item.ativo ? 'Desativar' : 'Ativar'}: ${item.texto}`}
                disabled={ocupado}
                onClick={() =>
                  void executar(
                    () =>
                      api.atualizarEnsinamento(item.id, { ativo: !item.ativo }),
                    false,
                  )
                }
              >
                {item.ativo ? 'Desativar' : 'Ativar'}
              </button>
              {apagando === item.id ? (
                <button
                  className="perigo"
                  aria-label={`Confirmar: apagar ${item.texto}`}
                  disabled={ocupado}
                  onClick={() =>
                    void executar(() => api.apagarEnsinamento(item.id), false)
                  }
                >
                  Confirmar: apagar
                </button>
              ) : (
                <button
                  className="secundario"
                  aria-label={`Apagar: ${item.texto}`}
                  onClick={() => setApagando(item.id)}
                >
                  Apagar
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>

      {itens.length === 0 && (
        <div className="subtitle">
          <p>Nenhum ainda. Exemplos:</p>
          <ul>
            {EXEMPLOS.map((exemplo) => (
              <li key={exemplo}>{exemplo}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="template-edicao">
        <label htmlFor="ensinamento-texto">
          {emEdicao ? 'Editar ensinamento' : 'Novo ensinamento'}
        </label>
        <textarea
          id="ensinamento-texto"
          rows={2}
          value={texto}
          maxLength={ENSINAMENTO_MAXIMO}
          placeholder={EXEMPLOS[0]}
          onChange={(e) => setTexto(e.target.value)}
        />
        <span className="muted">
          {texto.length}/{ENSINAMENTO_MAXIMO}
        </span>

        <div className="template-acoes">
          <button
            disabled={ocupado || !texto.trim()}
            onClick={() =>
              void executar(() =>
                emEdicao
                  ? api.atualizarEnsinamento(emEdicao, { texto })
                  : api.criarEnsinamento({ texto }),
              )
            }
          >
            {emEdicao ? 'Salvar' : 'Ensinar'}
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
