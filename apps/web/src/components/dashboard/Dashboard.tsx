import { useCallback, useEffect, useState } from 'react';
import { definirInvestimento, obterMetricas } from '../../lib/api';
import type {
  LinhaDeCampanha,
  LinhaDeCidade,
  LinhaSimples,
  Metricas,
} from '../../types';
import { CustoMetaCard } from './CustoMetaCard';
import { ResumoDoDiaCard } from './ResumoDoDiaCard';

/** Atalhos de periodo: a pergunta da clinica quase sempre e "e neste mes?". */
const ATALHOS: { rotulo: string; dias: number }[] = [
  { rotulo: '7 dias', dias: 7 },
  { rotulo: '30 dias', dias: 30 },
  { rotulo: '90 dias', dias: 90 },
];

const DIAS_PADRAO = 30;

function paraInput(data: Date): string {
  return data.toISOString().slice(0, 10);
}

function periodoDeDias(dias: number): { de: string; ate: string } {
  const agora = new Date();

  return {
    de: paraInput(new Date(agora.getTime() - dias * 24 * 60 * 60 * 1000)),
    ate: paraInput(agora),
  };
}

const moeda = (valor: number): string =>
  valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const percentual = (fracao: number | null): string =>
  fracao === null ? '—' : `${Math.round(fracao * 100)}%`;

const minutos = (valor: number | null): string => {
  if (valor === null) return '—';
  if (valor < 60) return `${valor} min`;

  const horas = Math.floor(valor / 60);

  return `${horas} h ${Math.round(valor - horas * 60)} min`;
};

/**
 * Dashboard da ETP12.
 *
 * Os doze indicadores da etapa, no periodo escolhido — menos receita e ROI, que
 * sao acumulados da campanha e ficam num bloco a parte, com o motivo escrito na
 * propria tela.
 */
export function Dashboard() {
  const [periodo, setPeriodo] = useState(() => periodoDeDias(DIAS_PADRAO));
  const [metricas, setMetricas] = useState<Metricas | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setErro(null);

    try {
      // O fim do dia entra inteiro: `ate` sem hora cortaria o proprio dia de hoje.
      setMetricas(
        await obterMetricas({
          de: new Date(`${periodo.de}T00:00:00`).toISOString(),
          ate: new Date(`${periodo.ate}T23:59:59`).toISOString(),
        }),
      );
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : 'Falha ao carregar');
    } finally {
      setCarregando(false);
    }
  }, [periodo.de, periodo.ate]);

  useEffect(() => {
    setCarregando(true);
    void carregar();
  }, [carregar]);

  return (
    <div className="container dashboard">
      <ResumoDoDiaCard />

      <section className="card">
        <div className="dashboard-topo">
          <h2>Dashboard</h2>

          <div className="dashboard-filtros">
            {ATALHOS.map((atalho) => (
              <button
                key={atalho.dias}
                className="aba"
                onClick={() => setPeriodo(periodoDeDias(atalho.dias))}
              >
                {atalho.rotulo}
              </button>
            ))}

            <label htmlFor="dashboard-de">De</label>
            <input
              id="dashboard-de"
              type="date"
              value={periodo.de}
              onChange={(evento) =>
                setPeriodo((atual) => ({ ...atual, de: evento.target.value }))
              }
            />

            <label htmlFor="dashboard-ate">Até</label>
            <input
              id="dashboard-ate"
              type="date"
              value={periodo.ate}
              onChange={(evento) =>
                setPeriodo((atual) => ({ ...atual, ate: evento.target.value }))
              }
            />
          </div>
        </div>

        {erro && <p className="erro">{erro}</p>}
        {carregando && !metricas && <p className="vazio">Carregando…</p>}
      </section>

      {metricas && (
        <>
          <section className="card">
            <div className="tiles">
              <Tile rotulo="Leads recebidos" valor={metricas.leads.recebidos} />
              <Tile
                rotulo="Taxa de resposta"
                valor={percentual(metricas.atendimento.taxaDeResposta)}
                detalhe={`${metricas.atendimento.conversasRespondidas} de ${metricas.atendimento.conversasComHumano} conversas`}
              />
              <Tile
                rotulo="1ª resposta (média)"
                valor={minutos(metricas.atendimento.tempoMedioPrimeiraRespostaMin)}
                detalhe={`em horário de atendimento · ${metricas.atendimento.conversasNaMedia} conversas`}
              />
              <Tile
                rotulo={`Respondidas em até ${metricas.atendimento.prazoPrimeiraRespostaMin} min`}
                valor={percentual(metricas.atendimento.taxaNoPrazo)}
                detalhe={detalheDoPrazo(metricas.atendimento)}
              />
              <Tile rotulo="Agendamentos" valor={metricas.agenda.agendamentos} />
              <Tile
                rotulo="Comparecimento"
                valor={percentual(metricas.agenda.taxaDeComparecimento)}
                detalhe={`${metricas.agenda.compareceram} compareceram`}
                tom="bom"
              />
              <Tile
                rotulo="Faltas"
                valor={metricas.agenda.faltaram}
                detalhe={`${metricas.agenda.cancelados} canceladas`}
                tom="ruim"
              />
            </div>
          </section>

          <CustoMetaCard
            de={new Date(`${periodo.de}T00:00:00`).toISOString()}
            ate={new Date(`${periodo.ate}T23:59:59`).toISOString()}
          />

          <section className="card">
            <h2>Leads por campanha</h2>
            <Barras linhas={metricas.leads.porCampanha} />
          </section>

          <section className="card">
            <h2>Leads por cidade</h2>
            <Barras linhas={metricas.leads.porCidade} />
            <p className="item-previa">
              Cidade preenchida no cadastro do cliente; quando falta, é estimada
              pelo DDD do telefone.
            </p>
          </section>

          <section className="card">
            <h2>Conversões por atendente</h2>
            {metricas.conversoes.porAtendente.length === 0 ? (
              <p className="vazio">Nenhum horário marcado no período.</p>
            ) : (
              <div className="tabela-rolagem junto">
                <table className="tabela">
                  <thead>
                    <tr>
                      <th>Atendente</th>
                      <th>Marcadas</th>
                      <th>Compareceram</th>
                      <th>Faltaram</th>
                    </tr>
                  </thead>
                  <tbody>
                    {metricas.conversoes.porAtendente.map((linha) => (
                      <tr key={linha.usuarioId ?? 'sem-atendente'}>
                        <td>{linha.nome}</td>
                        <td>{linha.marcadas}</td>
                        <td>{linha.compareceram}</td>
                        <td>{linha.faltaram}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card">
            <h2>Conversões por profissional</h2>
            {metricas.conversoes.porDentista.length === 0 ? (
              <p className="vazio">Nenhum horário com profissional no período.</p>
            ) : (
              <div className="tabela-rolagem junto">
                <table className="tabela">
                  <thead>
                    <tr>
                      <th>Profissional</th>
                      <th>Atendidas</th>
                      <th>Faltas</th>
                    </tr>
                  </thead>
                  <tbody>
                    {metricas.conversoes.porDentista.map((linha) => (
                      <tr key={linha.dentistaId ?? 'sem-dentista'}>
                        <td>{linha.nome}</td>
                        <td>{linha.atendidas}</td>
                        <td>{linha.faltas}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <Campanhas campanhas={metricas.campanhas} aoSalvar={carregar} />
        </>
      )}
    </div>
  );
}

function Tile({
  rotulo,
  valor,
  detalhe,
  tom,
}: {
  rotulo: string;
  valor: string | number;
  detalhe?: string;
  tom?: 'bom' | 'ruim';
}) {
  return (
    <div className="tile">
      <span className="tile-rotulo">{rotulo}</span>
      <strong className={tom ? `tile-valor ${tom}` : 'tile-valor'}>
        {valor}
      </strong>
      {detalhe && <span className="tile-detalhe">{detalhe}</span>}
    </div>
  );
}

/**
 * Barras horizontais de uma serie so: comprimento e o unico canal, e o numero
 * fica escrito ao lado — quem nao distingue a cor le a linha do mesmo jeito.
 */
function Barras({ linhas }: { linhas: (LinhaSimples | LinhaDeCidade)[] }) {
  if (linhas.length === 0) {
    return <p className="vazio">Nenhum lead no período.</p>;
  }

  const maior = Math.max(...linhas.map((linha) => linha.total));

  return (
    <ul className="barras">
      {linhas.map((linha) => {
        const estimados = 'estimados' in linha ? linha.estimados : 0;

        return (
          <li key={linha.rotulo}>
            <div className="barra-topo">
              <span>{linha.rotulo}</span>
              <strong>
                {linha.total}
                {estimados > 0 && (
                  <span className="barra-nota"> · {estimados} pelo DDD</span>
                )}
              </strong>
            </div>
            <div
              className="barra-trilho"
              title={`${linha.rotulo}: ${linha.total}`}
            >
              <div
                className="barra-preenchida"
                style={{ width: `${(linha.total / maior) * 100}%` }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Receita e ROI (ETP12), acumulados desde o inicio da campanha.
 *
 * O investimento que a clinica registra e o total ja gasto; comparar meses de
 * gasto com a receita de uma semana daria um ROI negativo sem significado. Por
 * isso este bloco ignora o filtro de periodo, e diz isso na tela.
 */
function Campanhas({
  campanhas,
  aoSalvar,
}: {
  campanhas: LinhaDeCampanha[];
  aoSalvar: () => Promise<void>;
}) {
  const [editando, setEditando] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState<string | null>(null);

  const salvar = async (campanhaId: string) => {
    const texto = editando[campanhaId]?.trim() ?? '';

    setSalvando(campanhaId);

    try {
      await definirInvestimento(
        campanhaId,
        texto ? Number(texto.replace(',', '.')) : null,
      );
      setEditando((atual) => {
        const proximo = { ...atual };
        delete proximo[campanhaId];

        return proximo;
      });
      await aoSalvar();
    } finally {
      setSalvando(null);
    }
  };

  return (
    <section className="card">
      <h2>Campanhas · receita e ROI</h2>
      <p className="item-previa">
        Acumulado desde o início de cada campanha — o investimento registrado é o
        total gasto, então comparar com a receita de um período curto não diria
        nada.
      </p>

      {campanhas.length === 0 ? (
        <p className="vazio">Nenhuma campanha cadastrada.</p>
      ) : (
        <div className="tabela-rolagem junto">
          <table className="tabela">
            <thead>
              <tr>
                <th>Campanha</th>
                <th>Leads</th>
                <th>Receita</th>
                <th>Investimento</th>
                <th>ROI</th>
              </tr>
            </thead>
            <tbody>
              {campanhas.map((campanha) => {
                const emEdicao = editando[campanha.campanhaId];

                return (
                  <tr key={campanha.campanhaId}>
                    <td>{campanha.nome}</td>
                    <td>{campanha.leads}</td>
                    <td>{moeda(campanha.receita)}</td>
                    <td className="celula-investimento">
                      <input
                        aria-label={`Investimento em ${campanha.nome}`}
                        inputMode="decimal"
                        placeholder="—"
                        value={
                          emEdicao ??
                          (campanha.investimento === null
                            ? ''
                            : String(campanha.investimento))
                        }
                        onChange={(evento) =>
                          setEditando((atual) => ({
                            ...atual,
                            [campanha.campanhaId]: evento.target.value,
                          }))
                        }
                      />
                      {emEdicao !== undefined && (
                        <button
                          className="primario pequeno"
                          disabled={salvando === campanha.campanhaId}
                          onClick={() => void salvar(campanha.campanhaId)}
                        >
                          Salvar
                        </button>
                      )}
                    </td>
                    <td className={campanha.roi !== null && campanha.roi < 0 ? 'ruim' : ''}>
                      {campanha.roi === null ? '—' : percentual(campanha.roi)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/**
 * Conta do "no prazo" (Lote 2): a que nunca foi respondida entra como atraso
 * assim que o prazo vence; antes disso fica de fora e aparece aqui.
 */
function detalheDoPrazo(atendimento: Metricas['atendimento']): string {
  const semResposta =
    atendimento.conversasComHumano -
    atendimento.conversasRespondidas -
    atendimento.aindaNoPrazo;
  const partes = [
    `${atendimento.respondidasNoPrazo} no prazo`,
    `${semResposta} sem resposta`,
  ];

  if (atendimento.aindaNoPrazo > 0) {
    partes.push(`${atendimento.aindaNoPrazo} ainda no prazo`);
  }

  return partes.join(' · ');
}
