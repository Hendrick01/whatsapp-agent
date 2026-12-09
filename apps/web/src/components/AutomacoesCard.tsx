import { useEffect, useState } from 'react';
import { listarAutomacoes } from '../lib/api';
import type { RegraDeAutomacao } from '../types';

/**
 * O que o sistema dispara sozinho em nome da clinica (ETP14).
 *
 * As regras sao fixas no codigo na v1, mas a clinica precisa conseguir ver quais
 * sao sem ler o codigo — sobretudo porque tres delas custam mensagem na Meta.
 */
export function AutomacoesCard() {
  const [regras, setRegras] = useState<RegraDeAutomacao[]>([]);
  const [ativas, setAtivas] = useState(true);
  const [ativasNaClinica, setAtivasNaClinica] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    void listarAutomacoes()
      .then((resposta) => {
        setRegras(resposta.regras);
        setAtivas(resposta.ativas);
        setAtivasNaClinica(resposta.ativasNaClinica);
      })
      .catch((falha: unknown) =>
        setErro(falha instanceof Error ? falha.message : 'Falha ao carregar'),
      );
  }, []);

  return (
    <section className="card">
      <h2>Automações {ativas && ativasNaClinica ? '' : '(desligadas)'}</h2>

      {ativas && !ativasNaClinica && (
        <p className="aviso">
          Desligadas para esta empresa pelo administrador, em Empresa → Recursos.
          Nada abaixo é enviado enquanto a chave estiver desligada.
        </p>
      )}

      {erro && <p className="erro">{erro}</p>}

      <ul className="automacoes">
        {regras.map((regra) => (
          <li key={regra.nome}>
            <strong>{regra.descricao}</strong>
            <span className="item-previa">
              {regra.template
                ? `Envia o template "${regra.template}" (precisa de aprovação da Meta)`
                : 'Aviso interno para a equipe, sem custo de mensagem'}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
