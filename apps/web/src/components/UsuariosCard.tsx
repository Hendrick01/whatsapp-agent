import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import type { UsuarioPublico } from '../types';

/** Visivel para ADMIN e SUPERVISOR — a lista completa vira tela propria na Fase 7. */
export function UsuariosCard() {
  const [usuarios, setUsuarios] = useState<UsuarioPublico[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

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

      {erro && <p className="muted">{erro}</p>}
      {!usuarios && !erro && <p className="muted">Carregando…</p>}

      {usuarios?.map((usuario) => (
        <div className="check" key={usuario.id}>
          <span>
            {usuario.nome} <span className="muted">· {usuario.email}</span>
          </span>
          <span className="badge">
            <span className={`dot ${usuario.ativo ? 'up' : 'down'}`} />
            {usuario.papel}
          </span>
        </div>
      ))}
    </section>
  );
}
