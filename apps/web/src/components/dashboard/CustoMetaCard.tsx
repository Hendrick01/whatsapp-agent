import { useEffect, useState } from 'react';
import { obterCustoMeta } from '../../lib/api';
import type { CustoMeta } from '../../types';

const CATEGORIAS: Record<string, string> = {
  marketing: 'Marketing',
  utility: 'Utilidade',
  authentication: 'Autenticação',
  service: 'Atendimento',
};

const rotulo = (categoria: string): string =>
  CATEGORIAS[categoria] ?? categoria;

const moeda = (valor: number): string =>
  valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Preço unitário com as três casas que a tabela da Meta usa. */
const preco = (valor: number): string =>
  valor.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 3,
  });

/**
 * Custo das mensagens na Meta (Lote 1).
 *
 * É o número que faltava para decidir quanto cobrar de cada clínica: a Meta
 * cobra por mensagem, e até aqui ninguém sabia quanto cada clínica gastava. A
 * Meta informa a categoria e se cobra; o preço vem da configuração do servidor,
 * e por isso a tela diz "estimativa".
 */
export function CustoMetaCard({ de, ate }: { de: string; ate: string }) {
  const [custo, setCusto] = useState<CustoMeta | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    let ativo = true;
    setErro(null);

    obterCustoMeta({ de, ate })
      .then((resposta) => {
        if (ativo) setCusto(resposta);
      })
      .catch((falha: unknown) => {
        if (ativo) {
          setErro(falha instanceof Error ? falha.message : 'Falha ao carregar');
        }
      });

    return () => {
      ativo = false;
    };
  }, [de, ate]);

  return (
    <section className="card">
      <h2>Custo da Meta (estimativa)</h2>

      {erro && <p className="erro">{erro}</p>}

      {custo && (
        <>
          {custo.mesAtual.acimaDoLimite && custo.mesAtual.limite !== null && (
            <p className="aviso">
              O gasto deste mês ({moeda(custo.mesAtual.total)}) passou do teto
              de {moeda(custo.mesAtual.limite)}.
            </p>
          )}

          <div className="tiles">
            <div className="tile">
              <span className="tile-rotulo">No período</span>
              <strong className="tile-valor">{moeda(custo.total)}</strong>
              <span className="tile-detalhe">
                {custo.cobradas} mensagens cobradas
              </span>
            </div>
            <div className="tile">
              <span className="tile-rotulo">Neste mês</span>
              <strong
                className={
                  custo.mesAtual.acimaDoLimite
                    ? 'tile-valor ruim'
                    : 'tile-valor'
                }
              >
                {moeda(custo.mesAtual.total)}
              </strong>
              <span className="tile-detalhe">
                {custo.mesAtual.limite === null
                  ? 'sem teto configurado'
                  : `teto de ${moeda(custo.mesAtual.limite)}`}
              </span>
            </div>
            <div className="tile">
              <span className="tile-rotulo">Gratuitas</span>
              <strong className="tile-valor">{custo.gratuitas}</strong>
              <span className="tile-detalhe">a Meta não cobrou</span>
            </div>
          </div>

          {custo.porCategoria.length === 0 ? (
            <p className="vazio">Nenhuma mensagem cobrada no período.</p>
          ) : (
            <table className="tabela">
              <thead>
                <tr>
                  <th>Categoria</th>
                  <th>Mensagens</th>
                  <th>Preço</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {custo.porCategoria.map((linha) => (
                  <tr key={linha.categoria}>
                    <td>{rotulo(linha.categoria)}</td>
                    <td>{linha.mensagens}</td>
                    <td>
                      {linha.precoUnitario === null
                        ? 'sem preço'
                        : preco(linha.precoUnitario)}
                    </td>
                    <td>{linha.total === null ? '—' : moeda(linha.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {custo.incompleto && (
            <p className="aviso">
              Há mensagens cobradas numa categoria sem preço configurado: o
              total está abaixo do real.
            </p>
          )}

          <p className="item-previa">
            A Meta informa em cada mensagem se cobra e em qual categoria; o
            preço por mensagem vem da configuração do servidor. Confira com a
            tabela de preços da Meta antes de usar este número para cobrar
            alguém.
          </p>
        </>
      )}
    </section>
  );
}
