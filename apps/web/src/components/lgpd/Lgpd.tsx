import { useCallback, useEffect, useState } from 'react';
import * as api from '../../lib/api';
import { ApiError } from '../../lib/api';
import { PedidosDoTitular } from './PedidosDoTitular';
import type {
  AcessoDeManutencao,
  ConcessaoDeManutencao,
  LogDeAuditoria,
  SituacaoLgpd,
} from '../../types';

const formatarData = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

/**
 * Tela de LGPD (ETP15), so para ADMIN. Junta as tres coisas que a etapa pede e
 * que ninguem enxergava ate agora: quanto tempo o dado fica guardado, quem
 * acessou o que, e quem tem acesso de suporte aberto neste momento.
 */
export function Lgpd() {
  const [situacao, setSituacao] = useState<SituacaoLgpd | null>(null);
  const [acessos, setAcessos] = useState<AcessoDeManutencao[]>([]);
  const [trilha, setTrilha] = useState<LogDeAuditoria[]>([]);
  const [apenasManutencao, setApenasManutencao] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [horas, setHoras] = useState(4);
  const [concessao, setConcessao] = useState<ConcessaoDeManutencao | null>(null);
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    try {
      const [situacaoAtual, listaDeAcessos, logs] = await Promise.all([
        api.situacaoLgpd(),
        api.listarAcessosDeManutencao(),
        api.listarAuditoria({ apenasManutencao, limite: 50 }),
      ]);

      setSituacao(situacaoAtual);
      setAcessos(listaDeAcessos);
      setTrilha(logs);
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha ao carregar');
    }
  }, [apenasManutencao]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const executar = async (acao: () => Promise<void>) => {
    setErro(null);
    setMensagem(null);
    setOcupado(true);

    try {
      await acao();
      await carregar();
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha na operação');
    } finally {
      setOcupado(false);
    }
  };

  const rodarRetencao = () =>
    executar(async () => {
      const resultado = await api.executarRetencao();
      const total = Object.values(resultado.anonimizados).reduce(
        (soma, valor) => soma + valor,
        0,
      );

      setMensagem(
        `Varredura concluída: ${total} cadastro(s) anonimizado(s), ` +
          `${resultado.acessosEncerrados} acesso(s) de manutenção encerrado(s).`,
      );
    });

  const conceder = () =>
    executar(async () => {
      setConcessao(await api.concederManutencao(motivo, horas));
      setMotivo('');
    });

  return (
    <div className="container">
      <PedidosDoTitular onAlterou={() => void carregar()} />

      <section className="card">
        <h2>Política de retenção</h2>

        {situacao && (
          <>
            <p className="subtitle">
              Lead sem comparecimento: {situacao.prazos.leadMeses} meses ·
              Cliente atendido: {situacao.prazos.pacienteMeses} meses ·
              Consentimento recusado: {situacao.prazos.recusaDias} dias
            </p>

            <ul className="numeros-lgpd">
              <li>
                <strong>{situacao.total}</strong> cadastros
              </li>
              <li>
                <strong>{situacao.anonimizados}</strong> já anonimizados
              </li>
              <li>
                <strong>{situacao.semConsentimento}</strong> sem consentimento
                registrado
              </li>
              <li>
                <strong>{situacao.recusaram}</strong> recusaram
              </li>
            </ul>
          </>
        )}

        <p className="subtitle">
          A varredura roda sozinha de hora em hora. O botão só antecipa a
          próxima.
        </p>
        <button onClick={() => void rodarRetencao()} disabled={ocupado}>
          Executar varredura agora
        </button>

        {mensagem && <p className="sucesso">{mensagem}</p>}
        {erro && <p className="erro">{erro}</p>}
      </section>

      <section className="card">
        <h2>Acesso de manutenção</h2>
        <p className="subtitle">
          Cria uma conta temporária para suporte técnico, com motivo registrado e
          expiração automática. Toda ação dessa conta entra na trilha, inclusive
          as leituras.
        </p>

        <label htmlFor="motivo-manutencao">Motivo</label>
        <input
          id="motivo-manutencao"
          type="text"
          value={motivo}
          onChange={(evento) => setMotivo(evento.target.value)}
          placeholder="Investigar falha no envio de mensagens"
        />

        <label htmlFor="horas-manutencao">Duração (horas)</label>
        <input
          id="horas-manutencao"
          type="number"
          min={1}
          value={horas}
          onChange={(evento) => setHoras(Number(evento.target.value))}
        />

        <button
          onClick={() => void conceder()}
          disabled={ocupado || motivo.trim().length < 5}
        >
          Conceder acesso
        </button>

        {concessao && (
          <div className="concessao">
            <p>
              <strong>Credencial criada.</strong> A senha aparece uma única vez —
              entregue por um canal seguro e feche esta mensagem.
            </p>
            <p>
              Usuário: <code>{concessao.email}</code>
              <br />
              Senha: <code>{concessao.senha}</code>
              <br />
              Expira em {formatarData(concessao.expiraEm)}
            </p>
            <button className="secundario" onClick={() => setConcessao(null)}>
              Já anotei
            </button>
          </div>
        )}

        {acessos.length === 0 ? (
          <p className="vazio">Nenhum acesso de manutenção concedido.</p>
        ) : (
          <div className="tabela-rolagem junto">
            <table className="tabela">
              <thead>
                <tr>
                  <th>Motivo</th>
                  <th>Concedido por</th>
                  <th>Expira</th>
                  <th>Requisições</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {acessos.map((acesso) => (
                  <tr key={acesso.id} className={acesso.ativo ? 'ativo' : ''}>
                    <td>{acesso.motivo}</td>
                    <td>{acesso.concedidoPor}</td>
                    <td>
                      {acesso.encerradoEm
                        ? `encerrado em ${formatarData(acesso.encerradoEm)}`
                        : formatarData(acesso.expiraEm)}
                    </td>
                    <td>{acesso.requisicoes}</td>
                    <td>
                      {acesso.ativo && (
                        <button
                          className="secundario"
                          disabled={ocupado}
                          onClick={() =>
                            void executar(() => api.encerrarManutencao(acesso.id))
                          }
                        >
                          Encerrar
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <h2>Trilha de auditoria</h2>
        <p className="subtitle">
          Registra quem fez o quê e quando. Nunca guarda o conteúdo do dado — só
          o nome dos campos tocados.
        </p>

        <label className="checkbox">
          <input
            type="checkbox"
            checked={apenasManutencao}
            onChange={(evento) => setApenasManutencao(evento.target.checked)}
          />
          Somente acessos de manutenção
        </label>

        {trilha.length === 0 ? (
          <p className="vazio">Nada registrado ainda.</p>
        ) : (
          <div className="tabela-rolagem junto">
            <table className="tabela">
              <thead>
                <tr>
                  <th>Quando</th>
                  <th>Quem</th>
                  <th>Ação</th>
                  <th>Recurso</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {trilha.map((log) => (
                  <tr key={log.id} className={log.manutencao ? 'manutencao' : ''}>
                    <td>{formatarData(log.criadoEm)}</td>
                    <td>{log.usuarioEmail ?? 'sistema'}</td>
                    <td>{log.acao}</td>
                    <td>
                      {log.recurso}
                      {log.detalhes?.campos && (
                        <span className="subtitle">
                          {' '}
                          ({log.detalhes.campos.join(', ')})
                        </span>
                      )}
                    </td>
                    <td>{log.statusHttp}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
