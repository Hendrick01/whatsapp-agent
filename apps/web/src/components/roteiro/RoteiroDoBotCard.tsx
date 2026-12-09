import { useCallback, useEffect, useState } from 'react';
import * as api from '../../lib/api';
import { ApiError } from '../../lib/api';
import type {
  ChaveDeTexto,
  ProblemaDoRoteiro,
  RoteiroDoBot,
  RoteiroPublico,
  ServicoDoRoteiro,
  VersaoDoRoteiro,
} from '../../types';

/** Somem do editor quando a pergunta da idade esta desligada (Lote 7). */
const TEXTOS_DA_IDADE: ChaveDeTexto[] = ['perguntaIdade', 'idadeInvalida'];
import { Cena, CENAS, PreviaNoCelular } from './PreviaNoCelular';

/**
 * Roteiro do bot (Lote 3, item 21 do comparativo com o guia): textos da
 * triagem, lista de serviços e botão da lista, com prévia no formato do
 * celular e histórico de versões.
 *
 * Nada muda para o paciente até salvar. Cada gravação vira uma versão, e
 * voltar a uma antiga grava uma nova copiada dela.
 */
export function RoteiroDoBotCard() {
  const [dados, setDados] = useState<RoteiroPublico | null>(null);
  const [rascunho, setRascunho] = useState<RoteiroDoBot | null>(null);
  const [problemas, setProblemas] = useState<ProblemaDoRoteiro[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [conflito, setConflito] = useState(false);
  const [sucesso, setSucesso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [cena, setCena] = useState<Cena>('triagem');
  const [historico, setHistorico] = useState<VersaoDoRoteiro[] | null>(null);
  const [emPrevia, setEmPrevia] = useState<{
    numero: number;
    roteiro: RoteiroDoBot;
  } | null>(null);
  const [confirmando, setConfirmando] = useState<number | null>(null);

  const aplicar = useCallback((novos: RoteiroPublico) => {
    setDados(novos);
    setRascunho(novos.roteiro);
    setProblemas([]);
    setConflito(false);
  }, []);

  const carregar = useCallback(async () => {
    setErro(null);

    try {
      aplicar(await api.obterRoteiro());
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha ao carregar');
    }
  }, [aplicar]);

  const carregarHistorico = useCallback(async () => {
    try {
      setHistorico(await api.historicoDoRoteiro());
    } catch (causa) {
      setErro(
        causa instanceof ApiError ? causa.message : 'Falha ao ler o histórico',
      );
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  if (!dados || !rascunho) {
    return (
      <section className="card">
        <h2>Roteiro do bot</h2>
        {erro ? (
          <p className="erro">{erro}</p>
        ) : (
          <p className="muted">Carregando…</p>
        )}
      </section>
    );
  }

  const alterado = JSON.stringify(rascunho) !== JSON.stringify(dados.roteiro);
  const { limites } = dados;

  const problemaDe = (campo: string): string | undefined =>
    problemas.find((problema) => problema.campo === campo)?.mensagem;

  const mexer = (novo: RoteiroDoBot) => {
    setRascunho(novo);
    setSucesso(null);
  };

  const mudarTexto = (chave: ChaveDeTexto, valor: string) =>
    mexer({ ...rascunho, textos: { ...rascunho.textos, [chave]: valor } });

  const mudarServico = (
    indice: number,
    campo: keyof ServicoDoRoteiro,
    valor: string,
  ) =>
    mexer({
      ...rascunho,
      servicos: rascunho.servicos.map((servico, i) =>
        i === indice ? { ...servico, [campo]: valor } : servico,
      ),
    });

  const moverServico = (indice: number, passo: -1 | 1) => {
    const servicos = [...rascunho.servicos];
    const [servico] = servicos.splice(indice, 1);
    servicos.splice(indice + passo, 0, servico);
    mexer({ ...rascunho, servicos });
  };

  const tirarServico = (indice: number) =>
    mexer({
      ...rascunho,
      servicos: rascunho.servicos.filter((_, i) => i !== indice),
    });

  const adicionarServico = () =>
    mexer({ ...rascunho, servicos: [...rascunho.servicos, { titulo: '' }] });

  const executar = async (
    acao: () => Promise<RoteiroPublico>,
    mensagem: (novos: RoteiroPublico) => string,
  ) => {
    setErro(null);
    setSucesso(null);
    setOcupado(true);

    try {
      const novos = await acao();
      aplicar(novos);
      setSucesso(mensagem(novos));
      setConfirmando(null);
      setEmPrevia(null);

      if (historico) await carregarHistorico();
    } catch (causa) {
      if (causa instanceof ApiError) {
        setErro(causa.message);
        setConflito(causa.status === 409);
        setProblemas(
          (causa.corpo as { problemas?: ProblemaDoRoteiro[] } | undefined)
            ?.problemas ?? [],
        );
      } else {
        setErro('Falha ao salvar');
      }
    } finally {
      setOcupado(false);
    }
  };

  const salvar = () =>
    executar(
      () => api.salvarRoteiro(rascunho, dados.numero),
      (novos) =>
        novos.numero === dados.numero
          ? 'Nada mudou em relação à versão em uso.'
          : `Salvo como versão ${novos.numero}. Vale a partir da próxima mensagem.`,
    );

  const restaurar = (numero: number) =>
    executar(
      () => api.restaurarRoteiro(numero, dados.numero),
      (novos) => `Versão ${numero} restaurada como versão ${novos.numero}.`,
    );

  const verNaPrevia = async (numero: number) => {
    try {
      setEmPrevia(await api.versaoDoRoteiro(numero));
    } catch (causa) {
      setErro(
        causa instanceof ApiError ? causa.message : 'Falha ao abrir a versão',
      );
    }
  };

  return (
    <section className="card roteiro">
      <h2>Roteiro do bot</h2>
      <p className="subtitle">
        O que o bot escreve na triagem e a lista de serviços. Use{' '}
        <code>{'{nome}'}</code> para o nome do cliente; um trecho entre
        colchetes some quando falta o dado dele, como em{' '}
        <code>{'[{nome}, ]como podemos ajudar?'}</code>. O pedido de
        consentimento não é editável: é a prova do aceite do cliente.
      </p>
      <p className="muted">
        {dados.numero === null
          ? 'Em uso: o roteiro padrão.'
          : `Em uso: versão ${dados.numero}.`}
      </p>

      <div className="roteiro-colunas">
        <div className="roteiro-edicao">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={rascunho.perguntarIdade}
              onChange={(e) =>
                mexer({ ...rascunho, perguntarIdade: e.target.checked })
              }
            />
            Perguntar a idade do cliente na triagem
          </label>
          {dados.definicoes.map((definicao) => {
            if (
              !rascunho.perguntarIdade &&
              TEXTOS_DA_IDADE.includes(definicao.chave)
            ) {
              return null;
            }

            const valor = rascunho.textos[definicao.chave];
            const problema = problemaDe(`textos.${definicao.chave}`);
            const id = `roteiro-${definicao.chave}`;

            return (
              <div className="roteiro-texto" key={definicao.chave}>
                <label htmlFor={id}>{definicao.rotulo}</label>
                <p className="muted">{definicao.quando}</p>
                <textarea
                  id={id}
                  rows={3}
                  maxLength={definicao.maximo}
                  value={valor}
                  aria-invalid={problema ? true : undefined}
                  onChange={(e) => mudarTexto(definicao.chave, e.target.value)}
                />
                <div className="roteiro-rodape">
                  <span className="muted">
                    {definicao.variaveis.length > 0
                      ? `Variáveis: ${definicao.variaveis.map((v) => `{${v}}`).join(' ')}`
                      : 'Sem variáveis'}
                  </span>
                  <span className="muted">
                    {valor.length}/{definicao.maximo}
                  </span>
                  {valor !== dados.padrao.textos[definicao.chave] && (
                    <button
                      type="button"
                      className="secundario"
                      onClick={() =>
                        mudarTexto(
                          definicao.chave,
                          dados.padrao.textos[definicao.chave],
                        )
                      }
                    >
                      Voltar ao padrão
                    </button>
                  )}
                </div>
                {problema && <p className="erro">{problema}</p>}
              </div>
            );
          })}

          <fieldset className="roteiro-servicos">
            <legend>Lista de serviços</legend>
            <label htmlFor="roteiro-rotulo">
              Texto do botão que abre a lista
            </label>
            <input
              id="roteiro-rotulo"
              value={rascunho.rotuloLista}
              maxLength={limites.rotuloListaMaximo}
              onChange={(e) =>
                mexer({ ...rascunho, rotuloLista: e.target.value })
              }
            />
            {problemaDe('rotuloLista') && (
              <p className="erro">{problemaDe('rotuloLista')}</p>
            )}

            <ol>
              {rascunho.servicos.map((servico, indice) => {
                const nome = servico.titulo || `serviço ${indice + 1}`;
                const problema =
                  problemaDe(`servicos.${indice}.titulo`) ??
                  problemaDe(`servicos.${indice}.descricao`);

                return (
                  <li key={indice}>
                    <div className="roteiro-servico">
                      <input
                        aria-label={`Nome do serviço ${indice + 1}`}
                        placeholder="Nome"
                        value={servico.titulo}
                        maxLength={limites.tituloMaximo}
                        onChange={(e) =>
                          mudarServico(indice, 'titulo', e.target.value)
                        }
                      />
                      <input
                        aria-label={`Descrição do serviço ${indice + 1}`}
                        placeholder="Descrição (opcional)"
                        value={servico.descricao ?? ''}
                        maxLength={limites.descricaoMaxima}
                        onChange={(e) =>
                          mudarServico(indice, 'descricao', e.target.value)
                        }
                      />
                      <button
                        type="button"
                        className="secundario"
                        aria-label={`Subir ${nome}`}
                        disabled={indice === 0}
                        onClick={() => moverServico(indice, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="secundario"
                        aria-label={`Descer ${nome}`}
                        disabled={indice === rascunho.servicos.length - 1}
                        onClick={() => moverServico(indice, 1)}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className="secundario"
                        aria-label={`Tirar ${nome}`}
                        disabled={rascunho.servicos.length === 1}
                        onClick={() => tirarServico(indice)}
                      >
                        ✕
                      </button>
                    </div>
                    {problema && <p className="erro">{problema}</p>}
                  </li>
                );
              })}
            </ol>
            {problemaDe('servicos') && (
              <p className="erro">{problemaDe('servicos')}</p>
            )}
            <button
              type="button"
              className="secundario"
              disabled={rascunho.servicos.length >= limites.servicosMaximos}
              onClick={adicionarServico}
            >
              Adicionar serviço
            </button>
            <p className="muted">
              {rascunho.servicos.length} de {limites.servicosMaximos}: o
              WhatsApp mostra até {limites.servicosMaximos} opções, com nome de
              até {limites.tituloMaximo} caracteres. Quem já escolheu um serviço
              continua com o nome que escolheu.
            </p>
          </fieldset>
        </div>

        <div className="roteiro-previa">
          <label htmlFor="roteiro-cena">Prévia</label>
          <select
            id="roteiro-cena"
            value={cena}
            onChange={(e) => setCena(e.target.value as Cena)}
          >
            {CENAS.map(({ valor, rotulo }) => (
              <option key={valor} value={valor}>
                {rotulo}
              </option>
            ))}
          </select>
          {emPrevia && (
            <p className="aviso">
              Mostrando a versão {emPrevia.numero}.{' '}
              <button
                type="button"
                className="secundario"
                onClick={() => setEmPrevia(null)}
              >
                Voltar ao rascunho
              </button>
            </p>
          )}
          <PreviaNoCelular
            roteiro={emPrevia?.roteiro ?? rascunho}
            fixos={dados.fixos}
            cena={cena}
          />
        </div>
      </div>

      {erro && <p className="erro">{erro}</p>}
      {conflito && (
        <button
          type="button"
          className="secundario"
          onClick={() => void carregar()}
        >
          Recarregar a versão nova
        </button>
      )}
      {sucesso && <p className="sucesso">{sucesso}</p>}

      <div className="roteiro-acoes">
        <button
          type="button"
          disabled={!alterado || ocupado}
          onClick={() => void salvar()}
        >
          {ocupado ? 'Salvando…' : 'Salvar'}
        </button>
        <button
          type="button"
          className="secundario"
          disabled={!alterado || ocupado}
          onClick={() => {
            setRascunho(dados.roteiro);
            setProblemas([]);
          }}
        >
          Descartar alterações
        </button>
        <button
          type="button"
          className="secundario"
          disabled={
            ocupado || JSON.stringify(rascunho) === JSON.stringify(dados.padrao)
          }
          onClick={() => mexer(dados.padrao)}
        >
          Voltar tudo ao padrão
        </button>
        <button
          type="button"
          className="secundario"
          onClick={() =>
            historico ? setHistorico(null) : void carregarHistorico()
          }
        >
          {historico ? 'Fechar histórico' : 'Ver histórico'}
        </button>
      </div>

      {historico && (
        <div className="roteiro-historico">
          <h3>Histórico de versões</h3>
          {historico.length === 0 && (
            <p className="muted">
              Nenhuma versão salva: o bot usa o roteiro padrão.
            </p>
          )}
          <ul>
            {historico.map((versao) => (
              <li key={versao.numero}>
                <div>
                  <strong>Versão {versao.numero}</strong>
                  {versao.numero === dados.numero && ' (em uso)'} ·{' '}
                  {new Date(versao.criadoEm).toLocaleString('pt-BR', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}{' '}
                  · {versao.autor ?? 'usuário removido'}
                </div>
                <p className="muted">
                  {versao.restauradaDe !== null
                    ? `Restaurada da versão ${versao.restauradaDe}. `
                    : ''}
                  {versao.mudancas.length > 0
                    ? `Mudou: ${versao.mudancas.join(', ')}.`
                    : 'Sem mudança de texto.'}
                </p>
                <div className="roteiro-acoes">
                  <button
                    type="button"
                    className="secundario"
                    onClick={() => void verNaPrevia(versao.numero)}
                  >
                    Ver na prévia
                  </button>
                  {versao.numero !== dados.numero &&
                    (confirmando === versao.numero ? (
                      <>
                        <span className="muted">
                          {alterado
                            ? 'As alterações não salvas serão descartadas.'
                            : 'Vira a versão em uso.'}
                        </span>
                        <button
                          type="button"
                          disabled={ocupado}
                          onClick={() => void restaurar(versao.numero)}
                        >
                          Confirmar restauração
                        </button>
                        <button
                          type="button"
                          className="secundario"
                          onClick={() => setConfirmando(null)}
                        >
                          Cancelar
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="secundario"
                        onClick={() => setConfirmando(versao.numero)}
                      >
                        Restaurar
                      </button>
                    ))}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
