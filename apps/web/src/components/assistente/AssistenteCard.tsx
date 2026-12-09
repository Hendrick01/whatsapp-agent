import { useCallback, useEffect, useState } from 'react';
import * as api from '../../lib/api';
import { EnsinarIsso } from './EnsinarIsso';
import { ApiError } from '../../lib/api';
import type {
  AssuntoDoAssistente,
  ComparacaoDoAssistente,
  ModoDoAssistente,
  PainelDoAssistente,
  PerfilDaSecretaria,
} from '../../types';

const MODOS: { valor: ModoDoAssistente; rotulo: string; descricao: string }[] =
  [
    {
      valor: 'DESLIGADO',
      rotulo: 'Desligado',
      descricao: 'Nenhuma conversa vai para o modelo.',
    },
    {
      valor: 'SOMBRA',
      rotulo: 'Sombra',
      descricao:
        'A secretária escreve o que responderia numa nota que só a equipe vê. Nada sai para o cliente. Serve para comparar com o que a equipe respondeu.',
    },
    {
      valor: 'COPILOTO',
      rotulo: 'Copiloto',
      descricao:
        'A nota ganha o botão "Usar esta resposta". A resposta entra no campo de texto, e quem envia é o atendente.',
    },
    {
      valor: 'SOZINHA',
      rotulo: 'Sozinha (fatos fixos)',
      descricao:
        'Responde sozinha, com o texto dos fatos abaixo, só perguntas de endereço, horário, convênios ou pagamento, uma por vez, enquanto a conversa está na fila. Assunto de saúde nunca sai sozinho. O resto fica como no copiloto.',
    },
  ];

const FATO_MAXIMO = 600;
const RAMO_MAXIMO = 80;

const percentual = (parte: number, todo: number): string =>
  todo === 0 ? '—' : `${Math.round((parte / todo) * 100)}%`;

/**
 * Assistente de IA (Lote 3, item 18), que no Lote 6 vira uma secretária nova
 * sem ramo suposto. Modo é do administrador; perfil e fatos, também da
 * supervisão. Ligar pela primeira vez pede as confirmações de privacidade e
 * contrato, e fica registrado quem confirmou.
 */
export function AssistenteCard() {
  const [painel, setPainel] = useState<PainelDoAssistente | null>(null);
  const [modo, setModo] = useState<ModoDoAssistente>('DESLIGADO');
  const [perfil, setPerfil] = useState<PerfilDaSecretaria>({
    ramo: '',
    tom: 'CORDIAL',
  });
  const [fatos, setFatos] = useState<Record<AssuntoDoAssistente, string>>({
    endereco: '',
    horario: '',
    convenios: '',
    pagamento: '',
  });
  const [confirmadas, setConfirmadas] = useState<string[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [comparacao, setComparacao] = useState<ComparacaoDoAssistente | null>(
    null,
  );

  const aplicar = useCallback((novo: PainelDoAssistente) => {
    setPainel(novo);
    setModo(novo.modo);
    setPerfil(novo.perfil);
    setFatos(novo.fatos);
    setConfirmadas([]);
  }, []);

  useEffect(() => {
    api
      .obterAssistente()
      .then(aplicar)
      .catch((causa: unknown) =>
        setErro(
          causa instanceof ApiError ? causa.message : 'Falha ao carregar',
        ),
      );
  }, [aplicar]);

  if (!painel) {
    return (
      <section className="card">
        <h2>Secretária de IA</h2>
        {erro ? (
          <p className="erro">{erro}</p>
        ) : (
          <p className="muted">Carregando…</p>
        )}
      </section>
    );
  }

  const pedeConfirmacao = modo !== 'DESLIGADO' && !painel.confirmacao;
  const faltaConfirmar =
    pedeConfirmacao && confirmadas.length < painel.confirmacoes.length;
  const perfilAlterado =
    perfil.ramo !== painel.perfil.ramo || perfil.tom !== painel.perfil.tom;
  const alterado =
    modo !== painel.modo ||
    perfilAlterado ||
    painel.assuntos.some(({ chave }) => fatos[chave] !== painel.fatos[chave]);

  const salvar = async () => {
    setErro(null);
    setSucesso(null);
    setOcupado(true);

    try {
      aplicar(
        await api.alterarAssistente({
          ...(modo !== painel.modo ? { modo } : {}),
          ...(perfilAlterado ? { perfil } : {}),
          fatos,
          ...(pedeConfirmacao ? { confirmacoes: confirmadas } : {}),
        }),
      );
      setSucesso('Salvo. Vale a partir da próxima mensagem do cliente.');
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha ao salvar');
    } finally {
      setOcupado(false);
    }
  };

  const verComparacao = async () => {
    if (comparacao) {
      setComparacao(null);
      return;
    }

    try {
      setComparacao(await api.comparacaoDoAssistente());
    } catch (causa) {
      setErro(
        causa instanceof ApiError ? causa.message : 'Falha ao ler a comparação',
      );
    }
  };

  return (
    <section className="card assistente">
      <h2>Secretária de IA</h2>
      <p className="subtitle">
        Ela começa como uma secretária nova: não sabe nada da empresa além do
        que está escrito aqui, e o que não souber diz que a equipe confirma.
        Ligue em degraus: sombra primeiro, compare com o que a equipe respondeu,
        e só então suba. O modelo recebe as últimas mensagens da conversa, sem
        notas internas, sem o nome e sem o telefone do cliente.
      </p>

      {painel.servidor.configurado ? (
        <p className="muted">Modelo no servidor: {painel.servidor.modelo}.</p>
      ) : (
        <p className="aviso">
          O servidor ainda não tem um modelo configurado (IA_URL). Enquanto
          isso, o assistente fica parado em qualquer modo.
        </p>
      )}

      <fieldset className="assistente-modos" disabled={!painel.podeMudarModo}>
        <legend>Modo</legend>
        {MODOS.map((opcao) => (
          <label key={opcao.valor} className="assistente-modo">
            <input
              type="radio"
              name="modo-do-assistente"
              value={opcao.valor}
              checked={modo === opcao.valor}
              onChange={() => {
                setModo(opcao.valor);
                setSucesso(null);
              }}
            />
            <span>
              <strong>{opcao.rotulo}</strong>
              <span className="muted">{opcao.descricao}</span>
            </span>
          </label>
        ))}
        {!painel.podeMudarModo && (
          <p className="muted">Só o administrador muda o modo.</p>
        )}
      </fieldset>

      {pedeConfirmacao && (
        <fieldset className="assistente-confirmacoes">
          <legend>Antes de ligar, confirme</legend>
          {painel.confirmacoes.map((item) => (
            <label key={item.chave} className="checkbox">
              <input
                type="checkbox"
                checked={confirmadas.includes(item.chave)}
                onChange={(e) =>
                  setConfirmadas((atual) =>
                    e.target.checked
                      ? [...atual, item.chave]
                      : atual.filter((c) => c !== item.chave),
                  )
                }
              />
              {item.texto}
            </label>
          ))}
        </fieldset>
      )}

      {painel.confirmacao && (
        <p className="muted">
          Privacidade e contrato confirmados por{' '}
          {painel.confirmacao.por ?? 'usuário removido'} em{' '}
          {new Date(painel.confirmacao.em).toLocaleDateString('pt-BR')}.
        </p>
      )}

      <h3>Quem é a secretária</h3>
      <div className="roteiro-texto">
        <label htmlFor="secretaria-ramo">O que a empresa faz</label>
        <input
          id="secretaria-ramo"
          type="text"
          maxLength={RAMO_MAXIMO}
          placeholder="Ex.: loja de roupas femininas, escritório de contabilidade"
          value={perfil.ramo}
          onChange={(e) => {
            setPerfil({ ...perfil, ramo: e.target.value });
            setSucesso(null);
          }}
        />
        <span className="muted">
          Em branco, ela não supõe o ramo. {perfil.ramo.length}/{RAMO_MAXIMO}
        </span>
      </div>
      <div className="roteiro-texto">
        <label htmlFor="secretaria-tom">Jeito de falar</label>
        <select
          id="secretaria-tom"
          value={perfil.tom}
          onChange={(e) => {
            setPerfil({
              ...perfil,
              tom: e.target.value as PerfilDaSecretaria['tom'],
            });
            setSucesso(null);
          }}
        >
          {painel.tons.map((tom) => (
            <option key={tom.chave} value={tom.chave}>
              {tom.rotulo.charAt(0).toUpperCase() + tom.rotulo.slice(1)}
            </option>
          ))}
        </select>
      </div>

      <h3>Fatos da empresa</h3>
      <p className="muted">
        É daqui que sai o texto do modo sozinha, sem passar pelo modelo. Em
        branco, o assistente não responde sozinho sobre o assunto.
      </p>
      {painel.assuntos.map(({ chave, rotulo }) => (
        <div className="roteiro-texto" key={chave}>
          <label htmlFor={`fato-${chave}`}>{rotulo}</label>
          <textarea
            id={`fato-${chave}`}
            rows={2}
            maxLength={FATO_MAXIMO}
            value={fatos[chave]}
            onChange={(e) => {
              setFatos({ ...fatos, [chave]: e.target.value });
              setSucesso(null);
            }}
          />
          <span className="muted">
            {fatos[chave].length}/{FATO_MAXIMO}
          </span>
        </div>
      ))}

      {erro && <p className="erro">{erro}</p>}
      {sucesso && <p className="sucesso">{sucesso}</p>}

      <div className="roteiro-acoes">
        <button
          type="button"
          disabled={!alterado || faltaConfirmar || ocupado}
          onClick={() => void salvar()}
        >
          {ocupado ? 'Salvando…' : 'Salvar'}
        </button>
        <button
          type="button"
          className="secundario"
          onClick={() => void verComparacao()}
        >
          {comparacao ? 'Fechar comparação' : 'Ver comparação'}
        </button>
      </div>

      {comparacao && (
        <div className="assistente-comparacao">
          <h3>Sugestão × resposta da equipe</h3>
          <p>
            Últimos {comparacao.dias} dias: {comparacao.resumo.sugestoes}{' '}
            sugestões, {comparacao.resumo.respondidas} respondidas pela equipe,{' '}
            {comparacao.resumo.usadas} usadas com o botão (
            {percentual(
              comparacao.resumo.usadas,
              comparacao.resumo.respondidas,
            )}{' '}
            das respondidas), {comparacao.resumo.enviadasSozinha} enviadas
            sozinhas.
          </p>
          {comparacao.itens.length === 0 && (
            <p className="muted">Nenhuma sugestão no período.</p>
          )}
          <ul>
            {comparacao.itens.map((item) => (
              <li key={item.id}>
                <p>
                  <strong>Cliente:</strong> {item.perguntaDoPaciente ?? '—'}
                </p>
                <p>
                  <strong>Secretária:</strong> {item.texto}
                </p>
                <p>
                  <strong>Equipe:</strong>{' '}
                  {item.enviadaSozinha
                    ? 'respondido sozinho com o arquivo de fatos'
                    : (item.respostaDoAtendente ?? 'sem resposta ainda')}
                </p>
                {!item.enviadaSozinha &&
                  item.respostaDoAtendente &&
                  (item.conhecimentoId ? (
                    <p className="muted">
                      A resposta da equipe já virou conhecimento.
                    </p>
                  ) : (
                    <EnsinarIsso
                      sugestaoId={item.id}
                      aoEnsinar={(conhecimentoId) =>
                        setComparacao((atual) =>
                          atual
                            ? {
                                ...atual,
                                itens: atual.itens.map((outro) =>
                                  outro.id === item.id
                                    ? { ...outro, conhecimentoId }
                                    : outro,
                                ),
                              }
                            : atual,
                        )
                      }
                    />
                  ))}
                <p className="muted">
                  {new Date(item.criadoEm).toLocaleString('pt-BR', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}
                  {item.usada && ' · usada com o botão'}
                  {item.motivo && ` · não saiu sozinha: ${item.motivo}`}
                  {` · ${(item.duracaoMs / 1000).toFixed(1)} s`}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
