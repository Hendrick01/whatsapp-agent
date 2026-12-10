import { useCallback, useEffect, useState } from 'react';
import * as api from '../../lib/api';
import { ApiError } from '../../lib/api';
import { baixar } from '../../lib/qr';
import type {
  ImportacaoDaEmpresa as Importacao,
  ImportacaoDesfeita,
  ResultadoDaImportacao,
  ResumoDaImportacao,
} from '../../types';

/**
 * Modelos das planilhas, no formato que o Excel em portugues abre direto
 * (UTF-8 com BOM e ponto e virgula). Os mesmos de docs/importacao/.
 */
export const MODELOS = {
  clientes: {
    arquivo: 'modelo-clientes.csv',
    linhas: [
      'Telefone;Nome;E-mail;Cidade;Etiquetas;Etapa;Cliente desde;Último contato;Observações',
      '(11) 99999-8888;Maria Souza;maria@exemplo.com;São Paulo;VIP, Retorno;Orçamento;15/03/2024;02/12/2026;Prefere falar à tarde',
      '(21) 3333-4444;Padaria Boa Massa;;Rio de Janeiro;;Concluído;10/01/2025;20/11/2026;',
    ],
  },
  historico: {
    arquivo: 'modelo-historico.csv',
    linhas: [
      'Telefone;Data;De;Texto',
      '(11) 99999-8888;02/12/2026 09:58;Cliente;Oi, ainda tem horário amanhã?',
      '(11) 99999-8888;02/12/2026 10:00;Carla;Tem sim! 14h serve?',
      '(11) 99999-8888;02/12/2026 10:01;Cliente;Serve, obrigada!',
    ],
  },
} as const;

const BOM = String.fromCharCode(0xfeff);

function baixarModelo(qual: keyof typeof MODELOS) {
  const modelo = MODELOS[qual];

  baixar(
    new Blob([BOM + modelo.linhas.join('\r\n') + '\r\n'], {
      type: 'text/csv;charset=utf-8',
    }),
    modelo.arquivo,
  );
}

const mensagemDe = (causa: unknown, padrao: string) =>
  causa instanceof ApiError ? causa.message : padrao;

const dataEHora = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

const contar = (n: number, um: string, varios: string) =>
  `${n} ${n === 1 ? um : varios}`;

/** Grava alguma coisa? Sem nada, o botao de importar nem aparece. */
const gravaAlgo = (resumo: ResumoDaImportacao) =>
  resumo.clientes.novos +
    resumo.clientes.completados +
    resumo.historico.importadas >
  0;

const NOME_DA_PLANILHA = { clientes: 'clientes', historico: 'histórico' };

function Resumo({ resumo }: { resumo: ResumoDaImportacao }) {
  const { clientes, historico } = resumo;
  const ignoradas = (['clientes', 'historico'] as const).filter(
    (planilha) => resumo.colunasIgnoradas[planilha].length > 0,
  );

  return (
    <div className="importacao-resumo">
      {clientes.linhas + clientes.soNoHistorico > 0 && (
        <>
          <h3>Clientes</h3>
          <ul className="numeros-lgpd">
            <li>
              <strong>{clientes.novos}</strong> novos
            </li>
            <li>
              <strong>{clientes.completados}</strong> completados
            </li>
            <li>
              <strong>{clientes.semMudanca}</strong> sem mudança
            </li>
            <li>
              <strong>{clientes.foraDoPrazo}</strong> fora do prazo
            </li>
            <li>
              <strong>{clientes.comErro}</strong> com erro
            </li>
          </ul>
          {clientes.soNoHistorico > 0 && (
            <p className="nota-de-custo">
              {contar(clientes.soNoHistorico, 'dos novos só aparece', 'dos novos só aparecem')}{' '}
              no histórico e {clientes.soNoHistorico === 1 ? 'entra' : 'entram'}{' '}
              só com o número.
            </p>
          )}
          {clientes.completados > 0 && (
            <p className="nota-de-custo">
              Quem já existe aqui só ganha o que está em branco e as etiquetas
              que faltam: nada que a equipe digitou é trocado.
            </p>
          )}
        </>
      )}

      {historico.linhas > 0 && (
        <>
          <h3>Histórico de conversas</h3>
          <ul className="numeros-lgpd">
            <li>
              <strong>{historico.importadas}</strong> mensagens
            </li>
            <li>
              <strong>{historico.jaImportadas}</strong> já importadas
            </li>
            <li>
              <strong>{historico.foraDoPrazo}</strong> fora do prazo
            </li>
            <li>
              <strong>{historico.comErro}</strong> com erro
            </li>
          </ul>
        </>
      )}

      {resumo.etiquetasNovas.length > 0 && (
        <p className="nota-de-custo">
          Etiquetas novas: {resumo.etiquetasNovas.join(', ')}.
        </p>
      )}
      {ignoradas.map((planilha) => (
        <p key={planilha} className="nota-de-custo">
          Colunas ignoradas ({NOME_DA_PLANILHA[planilha]}):{' '}
          {resumo.colunasIgnoradas[planilha].join(', ')}.
        </p>
      ))}

      {resumo.ocorrencias.length > 0 && (
        <details className="importacao-ocorrencias">
          <summary>
            {contar(resumo.totalDeOcorrencias, 'linha precisa', 'linhas precisam')}{' '}
            de atenção
          </summary>
          <div className="tabela-rolagem">
            <table className="tabela">
              <thead>
                <tr>
                  <th>Planilha</th>
                  <th>Linha</th>
                  <th>O quê</th>
                  <th>Por quê</th>
                </tr>
              </thead>
              <tbody>
                {resumo.ocorrencias.map((ocorrencia) => (
                  <tr key={`${ocorrencia.planilha}-${ocorrencia.linha}-${ocorrencia.motivo}`}>
                    <td>{NOME_DA_PLANILHA[ocorrencia.planilha]}</td>
                    <td>{ocorrencia.linha}</td>
                    <td>{ocorrencia.tipo}</td>
                    <td>{ocorrencia.motivo}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {resumo.totalDeOcorrencias > resumo.ocorrencias.length && (
            <p className="nota-de-custo">
              Mostrando as {resumo.ocorrencias.length} primeiras de{' '}
              {resumo.totalDeOcorrencias}.
            </p>
          )}
        </details>
      )}
    </div>
  );
}

function textoDoDesfeito(desfeita: ImportacaoDesfeita): string {
  const partes = [
    `${contar(desfeita.clientesRemovidos, 'cliente removido', 'clientes removidos')} e ${contar(desfeita.mensagensRemovidas, 'mensagem', 'mensagens')} do histórico`,
  ];

  if (desfeita.clientesRevertidos > 0) {
    partes.push(
      `${contar(desfeita.clientesRevertidos, 'cadastro que já existia voltou', 'cadastros que já existiam voltaram')} como ${desfeita.clientesRevertidos === 1 ? 'era' : 'eram'}`,
    );
  }
  if (desfeita.clientesMantidos > 0) {
    partes.push(
      `${contar(desfeita.clientesMantidos, 'mudou', 'mudaram')} depois da importação e ${desfeita.clientesMantidos === 1 ? 'ficou como está' : 'ficaram como estão'}`,
    );
  }

  return `Importação desfeita: ${partes.join('; ')}.`;
}

interface Props {
  empresa: { id: string; nome: string };
  aoFechar: () => void;
}

/**
 * Importacao de quem vem de outra plataforma (Lote 10): manda as planilhas,
 * ve a simulacao e so entao grava. A mais recente pode ser desfeita enquanto
 * ninguem que ela trouxe conversou por aqui.
 */
export function ImportacaoDaEmpresa({ empresa, aoFechar }: Props) {
  const [origem, setOrigem] = useState('');
  const [clientes, setClientes] = useState<File | null>(null);
  const [historico, setHistorico] = useState<File | null>(null);
  const [simulacao, setSimulacao] = useState<ResumoDaImportacao | null>(null);
  const [gravada, setGravada] = useState<ResultadoDaImportacao | null>(null);
  const [lista, setLista] = useState<Importacao[]>([]);
  const [confirmando, setConfirmando] = useState<string | null>(null);
  const [desfeita, setDesfeita] = useState<ImportacaoDesfeita | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  // Muda a chave dos campos de arquivo para limpa-los depois de gravar.
  const [rodada, setRodada] = useState(0);

  const carregar = useCallback(async () => {
    try {
      setLista(await api.listarImportacoes(empresa.id));
    } catch (causa) {
      setErro(mensagemDe(causa, 'Falha ao carregar as importações'));
    }
  }, [empresa.id]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  /** Qualquer mudanca no que vai ser enviado pede outra simulacao. */
  const mudou = () => {
    setSimulacao(null);
    setGravada(null);
    setDesfeita(null);
    setErro(null);
  };

  const podeSimular =
    origem.trim().length > 0 && (clientes !== null || historico !== null);

  const enviar = async (gravar: boolean) => {
    setErro(null);
    setDesfeita(null);
    setOcupado(true);

    try {
      const resultado = await api.importarPlanilhas(empresa.id, {
        origem: origem.trim(),
        gravar,
        ...(clientes ? { clientes } : {}),
        ...(historico ? { historico } : {}),
      });

      if (gravar) {
        setGravada(resultado);
        setSimulacao(null);
        setClientes(null);
        setHistorico(null);
        setRodada((atual) => atual + 1);
        await carregar();
      } else {
        setSimulacao(resultado.resumo);
      }
    } catch (causa) {
      setErro(mensagemDe(causa, 'Falha ao enviar as planilhas'));
    } finally {
      setOcupado(false);
    }
  };

  const desfazer = async (importacao: Importacao) => {
    setErro(null);
    setGravada(null);
    setOcupado(true);

    try {
      setDesfeita(await api.desfazerImportacao(empresa.id, importacao.id));
      setConfirmando(null);
      await carregar();
    } catch (causa) {
      setErro(mensagemDe(causa, 'Falha ao desfazer'));
      setConfirmando(null);
      await carregar();
    } finally {
      setOcupado(false);
    }
  };

  return (
    <section className="card">
      <div className="importacao-topo">
        <h2>Importar para {empresa.nome}</h2>
        <button className="secundario" onClick={aoFechar}>
          Fechar
        </button>
      </div>
      <p className="subtitle">
        Para quem vem de outra plataforma: os clientes e o histórico de
        conversas, em planilhas CSV (no Excel, Salvar como &gt; CSV). A
        simulação não grava nada. O consentimento não vem junto: o bot pede no
        primeiro contato.
      </p>
      <p className="nota-de-custo">
        Modelos:{' '}
        <button
          className="secundario pequeno"
          onClick={() => baixarModelo('clientes')}
        >
          Planilha de clientes
        </button>{' '}
        <button
          className="secundario pequeno"
          onClick={() => baixarModelo('historico')}
        >
          Histórico de conversas
        </button>
      </p>

      <label htmlFor="importacao-origem">De qual plataforma</label>
      <input
        id="importacao-origem"
        maxLength={60}
        placeholder="Kommo, RD Station, planilha do Excel…"
        value={origem}
        onChange={(evento) => {
          setOrigem(evento.target.value);
          mudou();
        }}
      />

      <label htmlFor="importacao-clientes">Planilha de clientes</label>
      <input
        key={`clientes-${rodada}`}
        id="importacao-clientes"
        type="file"
        accept=".csv,text/csv"
        onChange={(evento) => {
          setClientes(evento.target.files?.[0] ?? null);
          mudou();
        }}
      />

      <label htmlFor="importacao-historico">Histórico de conversas</label>
      <input
        key={`historico-${rodada}`}
        id="importacao-historico"
        type="file"
        accept=".csv,text/csv"
        onChange={(evento) => {
          setHistorico(evento.target.files?.[0] ?? null);
          mudou();
        }}
      />

      <div className="importacao-acoes">
        <button
          disabled={!podeSimular || ocupado}
          onClick={() => void enviar(false)}
        >
          {ocupado && !simulacao ? 'Simulando…' : 'Simular'}
        </button>
      </div>

      {simulacao && (
        <div className="concessao" aria-label="Simulação">
          <strong>Simulação: nada foi gravado ainda.</strong>
          <Resumo resumo={simulacao} />
          {gravaAlgo(simulacao) ? (
            <button disabled={ocupado} onClick={() => void enviar(true)}>
              {ocupado ? 'Importando…' : 'Importar'}
            </button>
          ) : (
            <p className="vazio">
              Nada para gravar: tudo o que as planilhas trazem já está aqui.
            </p>
          )}
        </div>
      )}

      {gravada && (
        <p className="sucesso">
          Importação gravada:{' '}
          {contar(gravada.resumo.clientes.novos, 'cliente novo', 'clientes novos')},{' '}
          {contar(gravada.resumo.clientes.completados, 'completado', 'completados')}{' '}
          e {contar(gravada.resumo.historico.importadas, 'mensagem', 'mensagens')}{' '}
          do histórico.
        </p>
      )}
      {desfeita && <p className="sucesso">{textoDoDesfeito(desfeita)}</p>}
      {erro && <p className="erro">{erro}</p>}

      <h3>Importações desta empresa</h3>
      {lista.length === 0 ? (
        <p className="vazio">Nenhuma importação ainda.</p>
      ) : (
        <div className="tabela-rolagem">
          <table className="tabela">
            <thead>
              <tr>
                <th>Quando</th>
                <th>De</th>
                <th>Por</th>
                <th>Novos</th>
                <th>Completados</th>
                <th>Mensagens</th>
                <th>Situação</th>
              </tr>
            </thead>
            <tbody>
              {lista.map((importacao) => (
                <tr key={importacao.id}>
                  <td>{dataEHora(importacao.criadoEm)}</td>
                  <td>{importacao.origem}</td>
                  <td>{importacao.autorEmail ?? 'comando no servidor'}</td>
                  <td>{importacao.resumo.clientes.novos}</td>
                  <td>{importacao.resumo.clientes.completados}</td>
                  <td>{importacao.resumo.historico?.importadas ?? 0}</td>
                  <td>
                    {importacao.desfeitaEm ? (
                      `Desfeita em ${dataEHora(importacao.desfeitaEm)}`
                    ) : importacao.desfazer?.pode ? (
                      confirmando === importacao.id ? (
                        <>
                          <button
                            className="perigo"
                            disabled={ocupado}
                            onClick={() => void desfazer(importacao)}
                          >
                            Confirmar
                          </button>{' '}
                          <button
                            className="secundario"
                            onClick={() => setConfirmando(null)}
                          >
                            Cancelar
                          </button>
                        </>
                      ) : (
                        <button
                          className="secundario"
                          onClick={() => setConfirmando(importacao.id)}
                        >
                          Desfazer
                        </button>
                      )
                    ) : (
                      (importacao.desfazer?.motivo ?? 'Gravada')
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {confirmando && (
        <p className="concessao">
          Desfazer tira os clientes que a importação criou, com o histórico e
          as etiquetas deles, e o histórico que ela pôs em quem já existia.
          Quem já existia volta a ter só o que tinha, a não ser que tenha
          mudado depois. Não dá para voltar atrás: para refazer, importe de
          novo.
        </p>
      )}
    </section>
  );
}
