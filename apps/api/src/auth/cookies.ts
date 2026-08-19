import type { CookieOptions, Request, Response } from 'express';

/**
 * Refresh token em cookie httpOnly (ETP15), migracao adiada la na Fase 2.
 *
 * O que muda na pratica: um XSS no painel deixa de conseguir ler o refresh
 * token — ele nao existe mais em `localStorage` nem em nenhum lugar que
 * JavaScript alcance. O access token continua so em memoria, com 15 minutos de
 * vida, entao a janela de estrago fica limitada ao tempo da aba aberta.
 *
 * `path` restrito a `/api/auth`: o cookie so viaja nas rotas que precisam dele,
 * e nao em toda chamada do painel.
 */
export const COOKIE_REFRESH = 'refresh_token';
export const CAMINHO_COOKIE_REFRESH = '/api/auth';

export function opcoesDoCookie(
  producao: boolean,
  expiraEmDias: number,
): CookieOptions {
  return {
    httpOnly: true,
    // `lax` e nao `strict`: o painel e o mesmo site da API (o Vite faz proxy de
    // `/api` em desenvolvimento, e em producao o Nginx serve os dois), e
    // `strict` quebraria o retorno de qualquer link externo para o painel.
    sameSite: 'lax',
    secure: producao,
    path: CAMINHO_COOKIE_REFRESH,
    maxAge: expiraEmDias * 24 * 60 * 60 * 1000,
  };
}

export function gravarCookieDeRefresh(
  resposta: Response,
  token: string,
  producao: boolean,
  expiraEmDias: number,
): void {
  resposta.cookie(COOKIE_REFRESH, token, opcoesDoCookie(producao, expiraEmDias));
}

export function limparCookieDeRefresh(
  resposta: Response,
  producao: boolean,
): void {
  resposta.clearCookie(COOKIE_REFRESH, {
    ...opcoesDoCookie(producao, 1),
    maxAge: undefined,
  });
}

export function lerCookieDeRefresh(requisicao: Request): string | undefined {
  const cookies = (requisicao as Request & { cookies?: Record<string, string> })
    .cookies;

  return cookies?.[COOKIE_REFRESH];
}
