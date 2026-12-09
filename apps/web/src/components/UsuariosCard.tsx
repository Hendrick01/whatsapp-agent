import { Fragment, useCallback, useEffect, useState } from 'react';
import {
  ApiError,
  definirUnidadesDoUsuario,
  liberarBloqueioDeUsuario,
  listarEquipe,
  listarUnidades,
  resetarSenhaDeUsuario,
} from '../lib/api';
import type { Unidade, UsuarioDaEquipe } from '../types';
import { ROTULO_DO_PAPEL } from '../lib/papeis';

/** Visivel para ADMIN e SUPERVISOR — a lista completa vira tela propria na Fase 7. */
export function UsuariosCard({ ehAdmin = false }: { ehAdmin?: boolean }) {
  const [usuarios, setUsuarios] = useState<UsuarioDaEquipe[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [resetado, setResetado] = useState<{
    email: string;
    senha: string;
  } | null>(null);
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
        <div className="concessao">
          <p>
            <strong>Senha temporária de {resetado.email}.</strong> Ela aparece
            uma única vez e vale só até a pessoa trocá-la no próximo acesso.
          </p>
          <p>
            <code>{resetado.senha}</code>
          </p>
          <button className="secundario" onClick={() => setResetado(null)}>
            Já anotei
          </button>
        </div>
      )}

      {usuarios?.map((usuario) => (
        <Fragment key={usuario.id}>
          <div className="check">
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
    </section>
  );
}

/** Mesmo arredondamento da mensagem do servidor, para os dois nao brigarem. */
const minutos = (segundos: number): number =>
  Math.max(1, Math.ceil(segundos / 60));
