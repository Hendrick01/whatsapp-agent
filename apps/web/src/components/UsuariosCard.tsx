import { useEffect, useState } from 'react';
import { apiFetch, ApiError, resetarSenhaDeUsuario } from '../lib/api';
import type { UsuarioPublico } from '../types';

/** Visivel para ADMIN e SUPERVISOR — a lista completa vira tela propria na Fase 7. */
export function UsuariosCard({ ehAdmin = false }: { ehAdmin?: boolean }) {
  const [usuarios, setUsuarios] = useState<UsuarioPublico[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [resetado, setResetado] = useState<{
    email: string;
    senha: string;
  } | null>(null);

  /**
   * Reset de senha (Fase 14.5). Fecha o caso mais comum de gente travada: quem
   * esqueceu a senha ficava dependendo de alguem mexer no banco. A senha e
   * gerada no servidor e aparece uma unica vez — quem reseta entrega por um
   * canal seguro, e o usuario e obrigado a troca-la no proximo acesso.
   */
  const resetar = async (usuario: UsuarioPublico) => {
    setErro(null);

    try {
      const { senhaTemporaria } = await resetarSenhaDeUsuario(usuario.id);
      setResetado({ email: usuario.email, senha: senhaTemporaria });
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha ao resetar');
    }
  };

  useEffect(() => {
    let ativo = true;

    apiFetch<UsuarioPublico[]>('/api/usuarios')
      .then((lista) => ativo && setUsuarios(lista))
      .catch((causa) => ativo && setErro(String(causa)));

    return () => {
      ativo = false;
    };
  }, []);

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
          </span>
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
