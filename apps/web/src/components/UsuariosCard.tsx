import {
  type FormEvent,
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  ApiError,
  cadastrarNaEquipe,
  definirUnidadesDoUsuario,
  liberarBloqueioDeUsuario,
  listarEquipe,
  listarUnidades,
  resetarSenhaDeUsuario,
} from '../lib/api';
import type { PapelUsuario, Unidade, UsuarioDaEquipe } from '../types';
import { O_QUE_O_PAPEL_FAZ, ROTULO_DO_PAPEL } from '../lib/papeis';

interface SenhaEntregue {
  email: string;
  senha: string;
}

const PESSOA_EM_BRANCO = {
  nome: '',
  email: '',
  papel: 'ATENDENTE' as PapelUsuario,
  unidadeIds: [] as string[],
};

/** Visivel para ADMIN e SUPERVISOR — a lista completa vira tela propria na Fase 7. */
export function UsuariosCard({ ehAdmin = false }: { ehAdmin?: boolean }) {
  const [usuarios, setUsuarios] = useState<UsuarioDaEquipe[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [resetado, setResetado] = useState<SenhaEntregue | null>(null);
  const [nova, setNova] = useState(PESSOA_EM_BRANCO);
  const [cadastrada, setCadastrada] = useState<SenhaEntregue | null>(null);
  const [cadastrando, setCadastrando] = useState(false);
  const [erroDoCadastro, setErroDoCadastro] = useState<string | null>(null);
  const [unidades, setUnidades] = useState<Unidade[]>([]);
  const [unidadesEmEdicao, setUnidadesEmEdicao] = useState<{
    usuarioId: string;
    marcadas: string[];
  } | null>(null);

  const carregar = useCallback(
    () =>
      listarEquipe()
        .then(setUsuarios)
        .catch((causa) => setErro(String(causa))),
    [],
  );

  const traduzir = (causa: unknown, padrao: string) =>
    setErro(causa instanceof ApiError ? causa.message : padrao);

  /**
   * Reset de senha (Fase 14.5). Fecha o caso mais comum de gente travada: quem
   * esqueceu a senha ficava dependendo de alguem mexer no banco. A senha e
   * gerada no servidor e aparece uma unica vez — quem reseta entrega por um
   * canal seguro, e o usuario e obrigado a troca-la no proximo acesso.
   */
  const resetar = async (usuario: UsuarioDaEquipe) => {
    setErro(null);

    try {
      const { senhaTemporaria } = await resetarSenhaDeUsuario(usuario.id);
      setResetado({ email: usuario.email, senha: senhaTemporaria });
    } catch (causa) {
      traduzir(causa, 'Falha ao resetar');
    }
  };

  /**
   * Cadastro de quem vai usar o painel (Lote 15). A senha segue o reset: o
   * servidor gera, a tela mostra uma vez e a pessoa troca no primeiro acesso.
   */
  const cadastrar = async (evento: FormEvent) => {
    evento.preventDefault();
    setErroDoCadastro(null);
    setCadastrando(true);

    try {
      const { usuario, senhaTemporaria } = await cadastrarNaEquipe({
        nome: nova.nome.trim(),
        email: nova.email.trim(),
        papel: nova.papel,
        // Admin vê todas as unidades: marcação feita antes de trocar o papel
        // não vai junto.
        unidadeIds: nova.papel === 'ADMIN' ? [] : nova.unidadeIds,
      });
      setCadastrada({ email: usuario.email, senha: senhaTemporaria });
      setNova(PESSOA_EM_BRANCO);
      await carregar();
    } catch (causa) {
      setErroDoCadastro(
        causa instanceof ApiError ? causa.message : 'Falha ao cadastrar',
      );
    } finally {
      setCadastrando(false);
    }
  };

  /**
   * Libera quem o limite de tentativas barrou (Fase 14.5, item 5). Existe
   * porque esperar o bloqueio vencer com paciente na fila nao e resposta — e
   * porque quem errou a senha nao consegue distinguir "errei" de "fui barrado"
   * sem alguem olhando esta lista.
   */
  const liberar = async (usuario: UsuarioDaEquipe) => {
    setErro(null);

    try {
      await liberarBloqueioDeUsuario(usuario.id);
      await carregar();
    } catch (causa) {
      traduzir(causa, 'Falha ao liberar o acesso');
    }
  };

  /**
   * Unidades de quem atende (Lote 5). Nenhuma marcada = todas; com alguma, a
   * pessoa vê só as conversas dessas unidades e as que ainda não têm unidade.
   */
  const salvarUnidades = async () => {
    if (!unidadesEmEdicao) {
      return;
    }

    setErro(null);

    try {
      await definirUnidadesDoUsuario(
        unidadesEmEdicao.usuarioId,
        unidadesEmEdicao.marcadas,
      );
      setUnidadesEmEdicao(null);
      await carregar();
    } catch (causa) {
      traduzir(causa, 'Falha ao salvar as unidades');
    }
  };

  const alternarUnidade = (unidadeId: string) =>
    setUnidadesEmEdicao((atual) =>
      atual
        ? {
            ...atual,
            marcadas: atual.marcadas.includes(unidadeId)
              ? atual.marcadas.filter((id) => id !== unidadeId)
              : [...atual.marcadas, unidadeId],
          }
        : atual,
    );

  useEffect(() => {
    void carregar();
    // Sem unidades (ou sem permissão para lê-las) o card fica como antes.
    listarUnidades()
      .then(setUnidades)
      .catch(() => setUnidades([]));
  }, [carregar]);

  const comUnidades = unidades.length >= 2;
  const nomesDasUnidades = (usuario: UsuarioDaEquipe): string => {
    if (usuario.papel === 'ADMIN') {
      return 'todas (administração)';
    }

    const nomes = unidades
      .filter((unidade) => usuario.unidadeIds.includes(unidade.id))
      .map((unidade) => unidade.nome);

    return nomes.length > 0 ? nomes.join(', ') : 'todas';
  };

  return (
    <section className="card">
      <h2>Equipe</h2>

      {erro && <p className="erro">{erro}</p>}
      {!usuarios && !erro && <p className="muted">Carregando…</p>}

      {resetado && (
        <SenhaTemporaria {...resetado} aoAnotar={() => setResetado(null)} />
      )}

      {usuarios?.map((usuario) => (
        <Fragment key={usuario.id}>
          <div className="check pessoa">
            <span>
              {usuario.nome} <span className="muted">· {usuario.email}</span>
              {comUnidades && (
                <span className="muted">
                  {' '}
                  · Unidades: {nomesDasUnidades(usuario)}
                </span>
              )}
            </span>
            <span className="badge">
              <span className={`dot ${usuario.ativo ? 'up' : 'down'}`} />
              {ROTULO_DO_PAPEL[usuario.papel]}
              {usuario.deveTrocarSenha && (
                <span className="etiqueta">senha temporária</span>
              )}
              {usuario.bloqueadoPorSegundos > 0 && (
                <span className="etiqueta">
                  bloqueado por {minutos(usuario.bloqueadoPorSegundos)} min
                </span>
              )}
            </span>
            {usuario.bloqueadoPorSegundos > 0 && (
              <button
                className="secundario"
                onClick={() => void liberar(usuario)}
              >
                Liberar acesso
              </button>
            )}
            {ehAdmin && usuario.ativo && (
              <button
                className="secundario"
                onClick={() => void resetar(usuario)}
              >
                Resetar senha
              </button>
            )}
            {ehAdmin && comUnidades && usuario.papel !== 'ADMIN' && (
              <button
                className="secundario"
                onClick={() =>
                  setUnidadesEmEdicao({
                    usuarioId: usuario.id,
                    marcadas: usuario.unidadeIds,
                  })
                }
              >
                Unidades de {usuario.nome}
              </button>
            )}
          </div>
          {unidadesEmEdicao?.usuarioId === usuario.id && (
            <fieldset className="template-edicao">
              <legend>Unidades que {usuario.nome} atende</legend>
              <p className="subtitle">
                Nenhuma marcada = todas. Com alguma, vê só as conversas dessas
                unidades e as que ainda não têm unidade.
              </p>
              {unidades.map((unidade) => (
                <label className="checkbox" key={unidade.id}>
                  <input
                    type="checkbox"
                    checked={unidadesEmEdicao.marcadas.includes(unidade.id)}
                    onChange={() => alternarUnidade(unidade.id)}
                  />
                  {unidade.nome}
                  {!unidade.ativa && ' (desativada)'}
                </label>
              ))}
              <div className="template-acoes">
                <button onClick={() => void salvarUnidades()}>
                  Salvar unidades
                </button>
                <button
                  className="secundario"
                  onClick={() => setUnidadesEmEdicao(null)}
                >
                  Cancelar
                </button>
              </div>
            </fieldset>
          )}
        </Fragment>
      ))}

      {ehAdmin && (
        <form className="template-edicao" onSubmit={(e) => void cadastrar(e)}>
          <h3>Nova pessoa</h3>

          <label htmlFor="equipe-nome">Nome</label>
          <input
            id="equipe-nome"
            type="text"
            value={nova.nome}
            maxLength={120}
            autoComplete="off"
            onChange={(e) => setNova({ ...nova, nome: e.target.value })}
          />

          <label htmlFor="equipe-email">E-mail (é com ele que a pessoa entra)</label>
          <input
            id="equipe-email"
            type="email"
            value={nova.email}
            autoComplete="off"
            onChange={(e) => setNova({ ...nova, email: e.target.value })}
          />

          <label htmlFor="equipe-papel">Função</label>
          <select
            id="equipe-papel"
            value={nova.papel}
            aria-describedby="equipe-papel-dica"
            onChange={(e) =>
              setNova({ ...nova, papel: e.target.value as PapelUsuario })
            }
          >
            {O_QUE_O_PAPEL_FAZ.map(({ papel }) => (
              <option key={papel} value={papel}>
                {ROTULO_DO_PAPEL[papel]}
              </option>
            ))}
          </select>
          <p className="subtitle" id="equipe-papel-dica">
            {O_QUE_O_PAPEL_FAZ.find(({ papel }) => papel === nova.papel)?.faz}
          </p>

          {comUnidades && nova.papel !== 'ADMIN' && (
            <fieldset className="template-edicao">
              <legend>Unidades que a pessoa atende</legend>
              <p className="subtitle">Nenhuma marcada = todas.</p>
              {unidades.map((unidade) => (
                <label className="checkbox" key={unidade.id}>
                  <input
                    type="checkbox"
                    checked={nova.unidadeIds.includes(unidade.id)}
                    onChange={() =>
                      setNova({
                        ...nova,
                        unidadeIds: nova.unidadeIds.includes(unidade.id)
                          ? nova.unidadeIds.filter((id) => id !== unidade.id)
                          : [...nova.unidadeIds, unidade.id],
                      })
                    }
                  />
                  {unidade.nome}
                  {!unidade.ativa && ' (desativada)'}
                </label>
              ))}
            </fieldset>
          )}

          {erroDoCadastro && <p className="erro">{erroDoCadastro}</p>}

          <div className="template-acoes">
            <button
              type="submit"
              disabled={
                cadastrando || nova.nome.trim().length < 2 || !nova.email.trim()
              }
            >
              Cadastrar
            </button>
          </div>
        </form>
      )}

      {/* Embaixo do formulário, onde a pessoa acabou de clicar. */}
      {cadastrada && (
        <SenhaTemporaria
          {...cadastrada}
          pessoasNaLista={usuarios?.length}
          aoAnotar={() => setCadastrada(null)}
        />
      )}
    </section>
  );
}

/** Senha gerada no servidor, do reset ou do cadastro: aparece uma vez só. */
function SenhaTemporaria({
  email,
  senha,
  pessoasNaLista,
  aoAnotar,
}: SenhaEntregue & { pessoasNaLista?: number; aoAnotar: () => void }) {
  const caixa = useRef<HTMLDivElement>(null);

  // Só aparece uma vez: rola até ela, para ninguém sair sem ver. De novo quando
  // a lista cresce, porque a linha nova, acima, empurra a caixa para baixo.
  useEffect(() => {
    caixa.current?.scrollIntoView({ block: 'nearest' });
  }, [senha, pessoasNaLista]);

  return (
    <div className="concessao" role="status" ref={caixa}>
      <p>
        <strong>Senha temporária de {email}.</strong> Ela aparece uma única vez
        e vale só até a pessoa trocá-la no próximo acesso. Entregue por um canal
        seguro.
      </p>
      <p>
        <code>{senha}</code>
      </p>
      <button type="button" className="secundario" onClick={aoAnotar}>
        Já anotei
      </button>
    </div>
  );
}

/** Mesmo arredondamento da mensagem do servidor, para os dois nao brigarem. */
const minutos = (segundos: number): number =>
  Math.max(1, Math.ceil(segundos / 60));
