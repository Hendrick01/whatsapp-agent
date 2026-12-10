import { useEffect, useState } from 'react';
import { obterResumoDoDia } from '../../lib/api';
import type { ResumoDoDia } from '../../types';
import { MOTIVOS_DA_PERDA } from '../kanban/Kanban';

type Qual = 'ontem' | 'hoje';

const percentual = (fracao: number | null): string =>
  fracao === null ? '—' : `${Math.round(fracao * 100)}%`;

const minutos = (valor: number | null): string =>
  valor === null ? '—' : `${valor} min`;

const hora = (instante: string): string =>
  new Date(instante).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });

const dataCurta = (dia: string): string => {
  const [, mes, numero] = dia.split('-');

  return `${numero}/${mes}`;
};

/**
 * Resumo do dia para a supervisão (Lote 2).
 *
 * Abre em "ontem", que é o dia fechado: é o que a supervisão lê de manhã para
 * saber como foi. "Hoje" mostra o parcial. Os números de atendimento e agenda
 * são os mesmos do dashboard, só que de um dia só; o que só existe aqui é quem
 * está esperando agora, a equipe e as perdas por motivo.
 */
export function ResumoDoDiaCard() {
  const [qual, setQual] = useState<Qual>('ontem');
  const [resumo, setResumo] = useState<ResumoDoDia | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    let ativo = true;
    setErro(null);

    // "Ontem" e "hoje" são os do calendário da clínica, que o servidor
    // resolve: o navegador pode estar em outro fuso.
    obterResumoDoDia(qual === 'hoje' ? 'hoje' : undefined)
      .then((resposta) => {
        if (ativo) setResumo(resposta);
      })
      .catch((falha: unknown) => {
        if (ativo) {
          setErro(falha instanceof Error ? falha.message : 'Falha ao carregar');
        }
      });

    return () => {
      ativo = false;
    };
  }, [qual]);

  return (
    <section className="card resumo-do-dia">
      <div className="dashboard-topo">
        <h2>
          Resumo do dia
          {resumo && (
            <span className="item-previa">
              {' '}
              · {dataCurta(resumo.dia)}
              {resumo.parcial ? ' (até agora)' : ''}
            </span>
          )}
        </h2>

        <div className="dashboard-filtros">
          {(['ontem', 'hoje'] as Qual[]).map((opcao) => (
            <button
              key={opcao}
              className={qual === opcao ? 'aba ativa' : 'aba'}
              aria-pressed={qual === opcao}
              onClick={() => setQual(opcao)}
            >
              {opcao === 'ontem' ? 'Ontem' : 'Hoje'}
            </button>
          ))}
        </div>
      </div>

      {erro && <p className="erro">{erro}</p>}

      {resumo && (
        <>
          {resumo.esperandoAgora.conversas > 0 &&
            resumo.esperandoAgora.desde && (
              <p className="aviso">
                Agora: {resumo.esperandoAgora.conversas}{' '}
                {resumo.esperandoAgora.conversas === 1
                  ? 'cliente esperando'
                  : 'clientes esperando'}{' '}
                resposta, o mais antigo desde{' '}
                {hora(resumo.esperandoAgora.desde)}.
              </p>
            )}

          <div className="tiles">
            <div className="tile">
              <span className="tile-rotulo">Leads novos</span>
              <strong className="tile-valor">{resumo.leadsNovos}</strong>
            </div>
            <div className="tile">
              <span className="tile-rotulo">
                Respondidas em até {resumo.atendimento.prazoPrimeiraRespostaMin}{' '}
                min
              </span>
              <strong className="tile-valor">
                {percentual(resumo.atendimento.taxaNoPrazo)}
              </strong>
              <span className="tile-detalhe">
                {resumo.atendimento.respondidasNoPrazo} de{' '}
                {resumo.atendimento.conversasComHumano} conversas · média{' '}
                {minutos(resumo.atendimento.tempoMedioPrimeiraRespostaMin)}
              </span>
            </div>
            <div className="tile">
              <span className="tile-rotulo">Horários do dia</span>
              <strong className="tile-valor">
                {resumo.agenda.agendamentos}
              </strong>
              <span className="tile-detalhe">
                {resumo.agenda.compareceram} vieram · {resumo.agenda.faltaram}{' '}
                faltaram
              </span>
            </div>
            <div className="tile">
              <span className="tile-rotulo">Orçamentos para retomar</span>
              <strong
                className={
                  resumo.orcamentos.paraRetomar > 0
                    ? 'tile-valor ruim'
                    : 'tile-valor'
                }
              >
                {resumo.orcamentos.paraRetomar}
              </strong>
              <span className="tile-detalhe">
                de {resumo.orcamentos.abertos} em aberto
              </span>
            </div>
            <div className="tile">
              <span className="tile-rotulo">Perdas</span>
              <strong className="tile-valor">{resumo.perdas.total}</strong>
              {resumo.perdas.porMotivo.length > 0 && (
                <span className="tile-detalhe">
                  {resumo.perdas.porMotivo
                    .map(
                      (linha) =>
                        `${
                          linha.motivo
                            ? MOTIVOS_DA_PERDA[linha.motivo]
                            : 'Sem motivo'
                        }: ${linha.total}`,
                    )
                    .join(' · ')}
                </span>
              )}
            </div>
          </div>

          {resumo.equipe.length === 0 ? (
            <p className="vazio">
              Ninguém da equipe respondeu clientes no dia.
            </p>
          ) : (
            <div className="tabela-rolagem junto">
              <table className="tabela">
                <thead>
                  <tr>
                    <th>Equipe</th>
                    <th>Respostas</th>
                    <th>Conversas</th>
                  </tr>
                </thead>
                <tbody>
                  {resumo.equipe.map((linha) => (
                    <tr key={linha.usuarioId}>
                      <td>{linha.nome}</td>
                      <td>{linha.respostas}</td>
                      <td>{linha.conversas}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
