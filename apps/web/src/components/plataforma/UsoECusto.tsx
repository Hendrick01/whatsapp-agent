import { Fragment, useEffect, useState } from 'react';
import * as api from '../../lib/api';
import { ApiError } from '../../lib/api';
import { moeda, precoPorMensagem, rotuloDaCategoria } from '../../lib/custo';
import { baixar } from '../../lib/qr';
import type { UsoDaEmpresa, UsoDoMes } from '../../types';

/** `AAAA-MM` deslocado em meses; o Date.UTC cuida da virada do ano. */
export function mesVizinho(mes: string, passo: number): string {
  const [ano, numero] = mes.split('-').map(Number);
  const data = new Date(Date.UTC(ano, numero - 1 + passo, 1));

  return `${data.getUTCFullYear()}-${String(data.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** "Dezembro de 2026" */
export function nomeDoMes(mes: string): string {
  const [ano, numero] = mes.split('-').map(Number);
  const nome = new Date(Date.UTC(ano, numero - 1, 1)).toLocaleDateString(
    'pt-BR',
    { month: 'long', year: 'numeric', timeZone: 'UTC' },
  );

  return nome.charAt(0).toUpperCase() + nome.slice(1);
}

/** "1 mensagem cobrada", "2 mensagens cobradas". */
export const contar = (n: number, singular: string, plural: string) =>
  `${n} ${n === 1 ? singular : plural}`;

/** Reais como o operador digita: "300", "300,50" ou "300.5". */
export function lerReais(texto: string): number | null {
  const limpo = texto.trim().replace(',', '.');

  return /^\d{1,8}(\.\d{1,2})?$/.test(limpo) ? Number(limpo) : null;
}

function descreverTeto(empresa: UsoDaEmpresa): string {
  if (empresa.teto.valor === null) {
    return empresa.teto.proprio ? 'Sem aviso' : 'Sem teto';
  }

  return empresa.teto.proprio
    ? moeda(empresa.teto.valor)
    : `${moeda(empresa.teto.valor)} (padrão)`;
}

/**
 * Uso e custo por empresa (Lote 9), na aba Plataforma: o que cada empresa
 * usou no mês e quanto isso custou na Meta, para cobrar e decidir quem paga a
 * Meta. Cada empresa conta o mês no próprio fuso. O teto só avisa: nada deixa
 * de sair quando a empresa passa dele.
 */
export function UsoECusto() {
  const [mes, setMes] = useState<string | undefined>(undefined);
  const [versao, setVersao] = useState(0);
  const [uso, setUso] = useState<UsoDoMes | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aberta, setAberta] = useState<string | null>(null);
  const [editando, setEditando] = useState<UsoDaEmpresa | null>(null);
  const [valorDoTeto, setValorDoTeto] = useState('');
  const [erroDoTeto, setErroDoTeto] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [baixando, setBaixando] = useState(false);

  useEffect(() => {
    let ativo = true;
    setErro(null);

    api
      .obterUsoDoMes(mes)
      .then((resposta) => {
        if (ativo) setUso(resposta);
      })
      .catch((causa: unknown) => {
        if (ativo) {
          setErro(causa instanceof ApiError ? causa.message : 'Falha ao carregar');
        }
      });

    return () => {
      ativo = false;
    };
  }, [mes, versao]);

  const editarTeto = (empresa: UsoDaEmpresa) => {
    setEditando(empresa);
    setErroDoTeto(null);
    setValorDoTeto(
      empresa.teto.proprio
        ? String(empresa.teto.valor ?? 0).replace('.', ',')
        : '',
    );
  };

  const salvarTeto = async (teto: number | null) => {
    if (!editando) return;

    setErroDoTeto(null);
    setSalvando(true);

    try {
      await api.definirTetoDaEmpresa(editando.id, teto);
      setEditando(null);
      setVersao((atual) => atual + 1);
    } catch (causa) {
      setErroDoTeto(
        causa instanceof ApiError ? causa.message : 'Falha ao salvar o teto',
      );
    } finally {
      setSalvando(false);
    }
  };

  const baixarPlanilha = async () => {
    if (!uso) return;

    setErro(null);
    setBaixando(true);

    try {
      baixar(await api.baixarPlanilhaDoUso(uso.mes), `uso-e-custo-${uso.mes}.csv`);
    } catch (causa) {
      setErro(
        causa instanceof ApiError ? causa.message : 'Falha ao baixar a planilha',
      );
    } finally {
      setBaixando(false);
    }
  };

  const tetoDigitado = lerReais(valorDoTeto);

  return (
    <section className="card">
      <h2>Uso e custo</h2>
      <p className="subtitle">
        O que cada empresa usou no mês e quanto isso custou na Meta. Cada
        empresa fecha o mês no próprio fuso.
      </p>

      <div className="uso-mes">
        <button
          className="secundario"
          aria-label="Mês anterior"
          disabled={!uso}
          onClick={() => uso && setMes(mesVizinho(uso.mes, -1))}
        >
          ‹
        </button>
        <input
          aria-label="Mês"
          type="month"
          value={uso?.mes ?? ''}
          onChange={(evento) => {
            if (evento.target.value) setMes(evento.target.value);
          }}
        />
        <button
          className="secundario"
          aria-label="Mês seguinte"
          disabled={!uso}
          onClick={() => uso && setMes(mesVizinho(uso.mes, 1))}
        >
          ›
        </button>
        {uso && <strong className="uso-mes-nome">{nomeDoMes(uso.mes)}</strong>}
        <button
          className="secundario uso-planilha"
          disabled={!uso || baixando}
          onClick={() => void baixarPlanilha()}
        >
          {baixando ? 'Baixando…' : 'Baixar planilha'}
        </button>
      </div>

      {erro && <p className="erro">{erro}</p>}

      {uso && (
        <>
          <div className="tiles">
            <div className="tile">
              <span className="tile-rotulo">Custo estimado</span>
              <strong className="tile-valor">{moeda(uso.total.custo)}</strong>
              <span className="tile-detalhe">
                {contar(uso.total.cobradas, 'mensagem cobrada', 'mensagens cobradas')}
              </span>
            </div>
            <div className="tile">
              <span className="tile-rotulo">Conversas</span>
              <strong className="tile-valor">{uso.total.conversas}</strong>
              <span className="tile-detalhe">
                {contar(uso.total.recebidas, 'recebida', 'recebidas')} ·{' '}
                {contar(uso.total.enviadas, 'enviada', 'enviadas')}
              </span>
            </div>
            <div className="tile">
              <span className="tile-rotulo">Gratuitas</span>
              <strong className="tile-valor">{uso.total.gratuitas}</strong>
              <span className="tile-detalhe">a Meta não cobrou</span>
            </div>
            <div className="tile">
              <span className="tile-rotulo">Acima do teto</span>
              <strong
                className={
                  uso.total.acimaDoTeto > 0 ? 'tile-valor ruim' : 'tile-valor'
                }
              >
                {uso.total.acimaDoTeto}
              </strong>
              <span className="tile-detalhe">
                {uso.total.acimaDoTeto === 1 ? 'empresa' : 'empresas'}
              </span>
            </div>
          </div>

          {uso.total.incompleto && (
            <p className="aviso">
              Há mensagens cobradas numa categoria sem preço configurado: o
              custo está abaixo do real.
            </p>
          )}
          {uso.total.aguardandoMeta > 0 && (
            <p className="nota-de-custo">
              {contar(
                uso.total.aguardandoMeta,
                'mensagem enviada',
                'mensagens enviadas',
              )}{' '}
              ainda sem a informação de cobrança da Meta: o custo pode subir quando ela
              chegar.
            </p>
          )}

          {uso.empresas.length === 0 ? (
            <p className="vazio">Nenhuma empresa cadastrada.</p>
          ) : (
            <div className="tabela-rolagem">
              <table className="tabela">
                <thead>
                  <tr>
                    <th>Empresa</th>
                    <th>Conversas</th>
                    <th>Recebidas</th>
                    <th>Enviadas</th>
                    <th>Cobradas</th>
                    <th>Custo estimado</th>
                    <th>Teto</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {uso.empresas.map((empresa) => (
                    <Fragment key={empresa.id}>
                      <tr className={empresa.teto.acima ? 'acima-do-teto' : ''}>
                        <td>
                          {empresa.nome}
                          {!empresa.ativa && (
                            <span className="uso-desativada"> (desativada)</span>
                          )}
                        </td>
                        <td>{empresa.conversas}</td>
                        <td>{empresa.mensagens.recebidas}</td>
                        <td>{empresa.mensagens.enviadas}</td>
                        <td>{empresa.custo.cobradas}</td>
                        <td className={empresa.teto.acima ? 'ruim' : ''}>
                          {moeda(empresa.custo.total)}
                          {empresa.custo.incompleto && ' *'}
                        </td>
                        <td>
                          {descreverTeto(empresa)}
                          {empresa.teto.acima && (
                            <strong className="ruim"> · passou do teto</strong>
                          )}
                        </td>
                        <td className="uso-acoes">
                          <button
                            className="secundario"
                            aria-expanded={aberta === empresa.id}
                            aria-label={`Detalhe de ${empresa.nome}`}
                            onClick={() =>
                              setAberta((atual) =>
                                atual === empresa.id ? null : empresa.id,
                              )
                            }
                          >
                            Detalhe
                          </button>{' '}
                          <button
                            className="secundario"
                            aria-label={`Teto de ${empresa.nome}`}
                            onClick={() => editarTeto(empresa)}
                          >
                            Teto
                          </button>
                        </td>
                      </tr>
                      {aberta === empresa.id && (
                        <tr className="uso-detalhe">
                          <td colSpan={8}>
                            <DetalheDaEmpresa empresa={empresa} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {editando && (
            <div className="concessao uso-teto">
              <label htmlFor="uso-teto-valor">
                Teto do custo da Meta por mês — {editando.nome}
              </label>
              <input
                id="uso-teto-valor"
                type="text"
                inputMode="decimal"
                placeholder="Ex.: 300,00"
                value={valorDoTeto}
                onChange={(evento) => setValorDoTeto(evento.target.value)}
              />
              <p className="nota-de-custo">
                Em reais. 0 tira o aviso desta empresa. &ldquo;Usar o
                padrão&rdquo; volta ao teto da plataforma (
                {uso.tetoPadrao === null ? 'sem teto' : moeda(uso.tetoPadrao)}
                ). O teto só avisa, aqui e no painel da empresa: nada deixa de
                sair.
              </p>
              <button
                disabled={salvando || tetoDigitado === null}
                onClick={() => void salvarTeto(tetoDigitado)}
              >
                Salvar
              </button>{' '}
              <button
                className="secundario"
                disabled={salvando || !editando.teto.proprio}
                onClick={() => void salvarTeto(null)}
              >
                Usar o padrão
              </button>{' '}
              <button className="secundario" onClick={() => setEditando(null)}>
                Cancelar
              </button>
              {valorDoTeto.trim() !== '' && tetoDigitado === null && (
                <p className="erro">Use um valor em reais, como 300 ou 300,50.</p>
              )}
              {erroDoTeto && <p className="erro">{erroDoTeto}</p>}
            </div>
          )}

          <p className="nota-de-custo">
            Estimativa: a Meta informa em cada mensagem se cobra e em qual
            categoria; o preço vem da configuração do servidor (
            {Object.entries(uso.precos)
              .map(
                ([categoria, valor]) =>
                  `${rotuloDaCategoria(categoria)} ${precoPorMensagem(valor)}`,
              )
              .join(', ') || 'nenhum preço configurado'}
            ). Confira com a fatura da Meta antes de cobrar.
          </p>
        </>
      )}
    </section>
  );
}

function DetalheDaEmpresa({ empresa }: { empresa: UsoDaEmpresa }) {
  return (
    <div>
      <p className="nota-de-custo">
        Mês contado no fuso {empresa.fusoHorario}.{' '}
        {contar(empresa.custo.gratuitas, 'gratuita', 'gratuitas')}
        {empresa.mensagens.falharam > 0 &&
          ` · ${contar(empresa.mensagens.falharam, 'recusada', 'recusadas')} pela Meta`}
        {empresa.custo.aguardandoMeta > 0 &&
          ` · ${empresa.custo.aguardandoMeta} ainda sem a informação de cobrança`}
        .
      </p>
      {empresa.custo.porCategoria.length === 0 ? (
        <p className="vazio">Nenhuma mensagem cobrada no mês.</p>
      ) : (
        <div className="tabela-rolagem junto">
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
              {empresa.custo.porCategoria.map((linha) => (
                <tr key={linha.categoria}>
                  <td>{rotuloDaCategoria(linha.categoria)}</td>
                  <td>{linha.mensagens}</td>
                  <td>
                    {linha.precoUnitario === null
                      ? 'sem preço'
                      : precoPorMensagem(linha.precoUnitario)}
                  </td>
                  <td>{linha.total === null ? '—' : moeda(linha.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
