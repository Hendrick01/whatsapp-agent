import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import * as api from '../lib/api';
import type { UsuarioPublico } from '../types';

interface AuthContextValue {
  usuario: UsuarioPublico | null;
  carregando: boolean;
  entrar: (email: string, senha: string) => Promise<void>;
  sair: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [usuario, setUsuario] = useState<UsuarioPublico | null>(null);
  const [carregando, setCarregando] = useState(true);

  // Restaura a sessao a partir do refresh token salvo ao abrir o painel.
  useEffect(() => {
    let ativo = true;

    const restaurar = async () => {
      if (!api.temSessaoSalva()) {
        if (ativo) setCarregando(false);
        return;
      }

      const renovou = await api.renovarSessao();

      try {
        if (renovou) {
          const perfil = await api.apiFetch<UsuarioPublico>('/api/auth/me');
          if (ativo) setUsuario(perfil);
        }
      } catch {
        api.definirSessao(null);
      } finally {
        if (ativo) setCarregando(false);
      }
    };

    void restaurar();
    return () => {
      ativo = false;
    };
  }, []);

  // A sessao pode morrer fora de uma acao do usuario (refresh token expirado).
  useEffect(() => {
    api.aoEncerrarSessao(() => setUsuario(null));
  }, []);

  const entrar = useCallback(async (email: string, senha: string) => {
    const sessao = await api.login(email, senha);
    setUsuario(sessao.usuario);
  }, []);

  const sair = useCallback(async () => {
    await api.logout();
    setUsuario(null);
  }, []);

  const valor = useMemo(
    () => ({ usuario, carregando, entrar, sair }),
    [usuario, carregando, entrar, sair],
  );

  return <AuthContext.Provider value={valor}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const contexto = useContext(AuthContext);

  if (!contexto) {
    throw new Error('useAuth precisa estar dentro de <AuthProvider>');
  }

  return contexto;
}
