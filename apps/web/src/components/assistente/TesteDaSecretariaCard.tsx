import { useState } from 'react';
import * as api from '../../lib/api';
import { ApiError } from '../../lib/api';
import type { ResultadoDoTeste } from '../../types';
import { TIPOS } from './ConhecimentosCard';

const PERGUNTA_MAXIMA = 1000;

const ROTULO = Object.fromEntries(TIPOS.map((t) => [t.valor, t.rotulo]));

interface Rodada {
  pergunta: string;
  resultado: ResultadoDoTeste;
}

/**
 * Testar a secretária antes de ligar (Lote 6). Faça a pergunta como um cliente
 * faria; ela responde com o que sabe hoje. Nada é enviado a ninguém nem fica
 * gravado, e funciona com ela desligada.
 */
export function TesteDaSecretariaCard() {
  const [pergunta, setPergunta] = useState('');
  const [rodadas, setRodadas] = useState<Rodada[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const perguntar = async () => {
    const texto = pergunta.trim();
    setErro(null);
    setOcupado(true);

    try {
      const resultado = await api.testarSecretaria(texto);
      // A mais nova em cima; guarda só as últimas cinco, e só na tela.
      setRodadas((antigas) =>
        [{ pergunta: texto, resultado }, ...antigas].slice(0, 5),
      );
      setPergunta('');
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha no teste');
    } finally {
      setOcupado(false);
    }
  };

  return (
    <section className="card teste-secretaria">
      <h2>Testar a secretária</h2>
      <p className="subtitle">
        Pergunte como um cliente perguntaria e veja o que ela responderia com o
        que sabe hoje. Nada é enviado nem fica gravado; funciona com ela
        desligada.
      </p>

      <label htmlFor="teste-pergunta">Pergunta de um cliente</label>
      <textarea
        id="teste-pergunta"
        rows={2}
        value={pergunta}
        maxLength={PERGUNTA_MAXIMA}
        placeholder="Vocês entregam no sábado?"
        onChange={(e) => setPergunta(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && pergunta.trim() && !ocupado) {
            e.preventDefault();
            void perguntar();
          }
        }}
      />
      <div className="template-acoes">
        <button
          type="button"
          disabled={ocupado || !pergunta.trim()}
          onClick={() => void perguntar()}
        >
          {ocupado ? 'Pensando…' : 'Perguntar'}
        </button>
      </div>

      {erro && <p className="erro">{erro}</p>}

      <ul className="templates">
        {rodadas.map(({ pergunta: feita, resultado }, indice) => (
          <li key={`${indice}-${feita}`} className="template">
            <p>
              <strong>Cliente:</strong> {feita}
            </p>
            <p>
              <strong>Secretária:</strong> {resultado.resposta}
            </p>
            {!resultado.noFormato && (
              <p className="aviso">
                O modelo saiu do formato combinado: na conversa de verdade isso
                fica só como sugestão.
              </p>
            )}
            <p className="muted">
              {resultado.conhecimentos.length > 0
                ? `Usou: ${resultado.conhecimentos
                    .map((item) => `${item.titulo} (${ROTULO[item.tipo]})`)
                    .join(', ')}.`
                : 'Nenhum conhecimento cadastrado tinha a ver com a pergunta.'}
            </p>
            <p className="muted">
              {resultado.sozinha.sairia
                ? `No modo sozinha, sairia sozinha: “${resultado.sozinha.texto}”`
                : `No modo sozinha, ficaria como sugestão: ${resultado.sozinha.motivo}.`}
              {` · ${(resultado.duracaoMs / 1000).toFixed(1)} s`}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
