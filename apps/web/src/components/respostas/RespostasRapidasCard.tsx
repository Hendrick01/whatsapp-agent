import { useCallback, useEffect, useState } from 'react';
import * as api from '../../lib/api';
import { ApiError } from '../../lib/api';
import type { RespostaRapida } from '../../types';

/**
 * Cadastro das respostas rápidas (Lote 2, item 7).
 *
 * Supervisão e administração cadastram; no painel de conversas o atendente
 * digita "/" e escolhe. A resposta entra no campo de texto, e não sai direto,
 * para dar tempo de ajustar antes de enviar.
 */
export function RespostasRapidasCard() {
  const [respostas, setRespostas] = useState<RespostaRapida[]>([]);
  const [emEdicao, setEmEdicao] = useState<string | null>(null);
  const [atalho, setAtalho] = useState('');
  const [texto, setTexto] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    try {
      setRespostas(await api.listarRespostasRapidas());
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha ao carregar');
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const limpar = () => {
    setEmEdicao(null);
    setAtalho('');
    setTexto('');
  };

  const executar = async (acao: () => Promise<unknown>) => {
    setErro(null);
    setOcupado(true);

    try {
      await acao();
      limpar();
      await carregar();
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha na operação');
    } finally {
      setOcupado(false);
    }
  };

  const salvar = () =>
    executar(() =>
      emEdicao
        ? api.atualizarRespostaRapida(emEdicao, { atalho, texto })
        : api.criarRespostaRapida({ atalho, texto }),
    );

  return (
    <section className="card">
      <h2>Respostas rápidas</h2>
      <p className="subtitle">
        No painel de conversas, digite / e o atalho para trazer o texto pronto.
        Ele entra no campo de resposta e pode ser ajustado antes de enviar.
      </p>

      {erro && <p className="erro">{erro}</p>}

      <ul className="templates">
        {respostas.map((resposta) => (
          <li key={resposta.id} className="template">
            <div className="template-topo">
              <strong>/{resposta.atalho}</strong>
            </div>
            <p className="template-texto">{resposta.texto}</p>
            <div className="template-acoes">
              <button
                className="secundario"
                onClick={() => {
                  setEmEdicao(resposta.id);
                  setAtalho(resposta.atalho);
                  setTexto(resposta.texto);
                  setErro(null);
                }}
              >
                Editar /{resposta.atalho}
              </button>
              <button
                className="secundario"
                disabled={ocupado}
                onClick={() =>
                  void executar(() => api.removerRespostaRapida(resposta.id))
                }
              >
                Remover /{resposta.atalho}
              </button>
            </div>
          </li>
        ))}
      </ul>

      {respostas.length === 0 && (
        <p className="subtitle">
          Nenhuma ainda. Bons começos: /endereco, /pix, /horario, /preparo.
        </p>
      )}

      <div className="template-edicao">
        <h3>{emEdicao ? 'Editar resposta' : 'Nova resposta'}</h3>

        <label htmlFor="resposta-atalho">Atalho</label>
        <input
          id="resposta-atalho"
          value={atalho}
          placeholder="pix"
          maxLength={31}
          onChange={(evento) => setAtalho(evento.target.value)}
        />

        <label htmlFor="resposta-texto">Texto</label>
        <textarea
          id="resposta-texto"
          rows={3}
          value={texto}
          placeholder="Nossa chave pix é o CNPJ…"
          onChange={(evento) => setTexto(evento.target.value)}
        />

        <div className="template-acoes">
          <button
            disabled={ocupado || !atalho.trim() || !texto.trim()}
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
