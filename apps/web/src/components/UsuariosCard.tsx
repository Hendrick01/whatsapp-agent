import { useCallback, useEffect, useState } from 'react';
import {
  ApiError,
  liberarBloqueioDeUsuario,
  listarEquipe,
  resetarSenhaDeUsuario,
} from '../lib/api';
import type { UsuarioDaEquipe } from '../types';

/** Visivel para ADMIN e SUPERVISOR — a lista completa vira tela propria na Fase 7. */
export function UsuariosCard({ ehAdmin = false }: { ehAdmin?: boolean }) {
  const [usuarios, setUsuarios] = useState<UsuarioDaEquipe[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [resetado, setResetado] = useState<{
    email: string;
    senha: string;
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

  useEffect(() => {
    void carregar();
  }, [carregar]);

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
        <div className="check" key={usuario.id}>
          <span>
            {usuario.nome} <span className="muted">· {usuario.email}</span>
          </span>
          <span className="badge">
            <span className={`dot ${usuario.ativo ? 'up' : 'down'}`} />
            {usuario.papel}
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
            <button className="secundario" onClick={() => void liberar(usuario)}>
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
        </div>
      ))}
    </section>
  );
}

/** Mesmo arredondamento da mensagem do servidor, para os dois nao brigarem. */
const minutos = (segundos: number): number => Math.max(1, Math.ceil(segundos / 60));
