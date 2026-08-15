import type { Sessao } from '../types';

const CHAVE_REFRESH = 'whatsapp-agent:refresh-token';

/**
 * O access token vive so em memoria; apenas o refresh token e persistido.
 * Trocar por cookies httpOnly e parte do endurecimento de LGPD (Fase 14).
 */
let accessToken: string | null = null;
let renovacaoEmAndamento: Promise<boolean> | null = null;
let aoEncerrar: (() => void) | null = null;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    mensagem: string,
  ) {
    super(mensagem);
  }
}

export function definirSessao(sessao: Sessao | null): void {
  accessToken = sessao?.accessToken ?? null;

  if (sessao) {
    localStorage.setItem(CHAVE_REFRESH, sessao.refreshToken);
  } else {
    localStorage.removeItem(CHAVE_REFRESH);
  }
}

export const lerRefreshToken = (): string | null =>
  localStorage.getItem(CHAVE_REFRESH);

export const temSessaoSalva = (): boolean => lerRefreshToken() !== null;

/** Registra o callback chamado quando a sessao nao pode mais ser renovada. */
export function aoEncerrarSessao(callback: () => void): void {
  aoEncerrar = callback;
}

export const obterAccessToken = (): string | null => accessToken;

async function requisitar<T>(
  caminho: string,
  init: RequestInit,
): Promise<{ resposta: Response; corpo: T | null }> {
  const resposta = await fetch(caminho, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...init.headers,
    },
  });

  const corpo = resposta.status === 204 ? null : ((await resposta.json()) as T);

  return { resposta, corpo };
}

/** Renova a sessao a partir do refresh token salvo. Chamadas simultaneas compartilham a mesma tentativa. */
export function renovarSessao(): Promise<boolean> {
  renovacaoEmAndamento ??= (async () => {
    const refreshToken = lerRefreshToken();
    if (!refreshToken) return false;

    try {
      const resposta = await fetch('/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });

      if (!resposta.ok) {
        definirSessao(null);
        aoEncerrar?.();
        return false;
      }

      definirSessao((await resposta.json()) as Sessao);
      return true;
    } finally {
      renovacaoEmAndamento = null;
    }
  })();

  return renovacaoEmAndamento;
}

/**
 * Fetch autenticado. Em caso de 401 tenta renovar a sessao uma vez e repete a
 * requisicao, para que o access token curto (15 min) nao derrube o atendente no
 * meio do expediente.
 */
export async function apiFetch<T>(
  caminho: string,
  init: RequestInit = {},
): Promise<T> {
  let { resposta, corpo } = await requisitar<T>(caminho, init);

  if (resposta.status === 401 && (await renovarSessao())) {
    ({ resposta, corpo } = await requisitar<T>(caminho, init));
  }

  if (!resposta.ok) {
    const mensagem =
      (corpo as { message?: string | string[] })?.message ??
      `Erro ${resposta.status}`;

    throw new ApiError(
      resposta.status,
      Array.isArray(mensagem) ? mensagem.join(', ') : mensagem,
    );
  }

  return corpo as T;
}

export async function login(email: string, senha: string): Promise<Sessao> {
  const sessao = await apiFetch<Sessao>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, senha }),
  });

  definirSessao(sessao);
  return sessao;
}

export async function logout(): Promise<void> {
  const refreshToken = lerRefreshToken();
  definirSessao(null);

  if (refreshToken) {
    // Melhor esforco: mesmo que a revogacao falhe, a sessao local ja acabou.
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    }).catch(() => undefined);
  }
}
