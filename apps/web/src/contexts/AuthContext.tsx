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
import type { DesafioDeSegundoFator, UsuarioPublico } from '../types';

interface AuthContextValue {
  usuario: UsuarioPublico | null;
  carregando: boolean;
  /**
   * Devolve o desafio quando o gestor tem 2FA ativo (ETP15) e `null` quando a
   * sessao ja abriu — quem decide o que mostrar e a tela de login.
   */
  entrar: (
    email: string,
    senha: string,
  ) => Promise<DesafioDeSegundoFator | null>;
  concluirSegundoFator: (desafio: string, codigo: string) => Promise<void>;
  sair: () => Promise<void>;
  /** Troca a propria senha e segue com a sessao nova que o servidor devolve. */
  trocarSenha: (senhaAtual: string, novaSenha: string) => Promise<void>;
  /**
   * Releitura do perfil. Atualiza o que a tela mostra, mas nao o que o token
   * permite: para sair de uma sessao restrita, use `renovarAcesso`.
   */
  recarregarPerfil: () => Promise<void>;
  /**
   * Troca o access token por um novo e rele o perfil (Lote 17). A restricao do
   * 2FA obrigatorio vai dentro do token: sem renovar, o painel abriria com tudo
   * em 403 ate o antigo vencer.
   */
  renovarAcesso: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [usuario, setUsuario] = useState<UsuarioPublico | null>(null);
  const [carregando, setCarregando] = useState(true);

  // Restaura a sessao ao abrir o painel. Desde a Fase 14 o refresh token esta
  // em cookie httpOnly (ETP15), invisivel para o JavaScript: nao ha como
  // consultar antes se existe sessao, entao o painel tenta renovar e trata a
  // recusa como "nao havia sessao".
  useEffect(() => {
    let ativo = true;

    const restaurar = async () => {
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
    const resultado = await api.login(email, senha);

    if (resultado.tipo === 'desafio') {
      return resultado.desafio;
    }

    setUsuario(resultado.sessao.usuario);
    return null;
  }, []);

  const concluirSegundoFator = useCallback(
    async (desafio: string, codigo: string) => {
      const sessao = await api.concluirSegundoFator(desafio, codigo);
      setUsuario(sessao.usuario);
    },
    [],
  );

  const trocarSenha = useCallback(
    async (senhaAtual: string, novaSenha: string) => {
      const sessao = await api.alterarSenha(senhaAtual, novaSenha);
      setUsuario(sessao.usuario);
    },
    [],
  );

  const recarregarPerfil = useCallback(async () => {
    setUsuario(await api.apiFetch<UsuarioPublico>('/api/auth/me'));
  }, []);

  const renovarAcesso = useCallback(async () => {
    // Recusada, a renovacao ja devolveu a pessoa ao login (`aoEncerrarSessao`).
    if (await api.renovarSessao()) {
      await recarregarPerfil();
    }
  }, [recarregarPerfil]);

  const sair = useCallback(async () => {
    await api.logout();
    setUsuario(null);
  }, []);

  const valor = useMemo(
    () => ({
      usuario,
      carregando,
      entrar,
      concluirSegundoFator,
      sair,
      trocarSenha,
      recarregarPerfil,
      renovarAcesso,
    }),
    [
      usuario,
      carregando,
      entrar,
      concluirSegundoFator,
      sair,
      trocarSenha,
      recarregarPerfil,
      renovarAcesso,
    ],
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
