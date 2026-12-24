import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  alterarSenha,
  ApiError,
  apiFetch,
  aoEncerrarSessao,
  definirSessao,
  obterAccessToken,
} from './api';
import type { Sessao } from '../types';

const sessao: Sessao = {
  accessToken: 'token-a',
  usuario: {
    id: 'u1',
    nome: 'Ana',
    email: 'ana@clinica.local',
    papel: 'ATENDENTE',
    ativo: true,
    clinicaId: 'c1',
    doisFatoresAtivo: false,
    precisa2fa: false,
    deveTrocarSenha: false,
    unidadeIds: [],
    operador: false,
  },
};

function resposta(corpo: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => corpo,
  } as Response;
}

describe('apiFetch', () => {
  beforeEach(() => {
    localStorage.clear();
    definirSessao(sessao);
  });

  it('manda o access token no header', async () => {
    const buscar = vi.fn().mockResolvedValue(resposta({ ok: true }));
    vi.stubGlobal('fetch', buscar);

    await apiFetch('/api/conversas');

    const headers = buscar.mock.calls[0][1].headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer token-a');
  });

  it('renova a sessao e repete a requisicao apos um 401', async () => {
    // E o que impede o access token de 15 min de derrubar o atendente no meio
    // do expediente.
    const buscar = vi
      .fn()
      .mockResolvedValueOnce(resposta({ message: 'expirado' }, 401))
      .mockResolvedValueOnce(resposta({ ...sessao, accessToken: 'token-b' }))
      .mockResolvedValueOnce(resposta([{ conversaId: 'x' }]));
    vi.stubGlobal('fetch', buscar);

    const resultado = await apiFetch<{ conversaId: string }[]>('/api/conversas');

    expect(resultado).toEqual([{ conversaId: 'x' }]);
    expect(buscar).toHaveBeenCalledTimes(3);
    expect(buscar.mock.calls[1][0]).toBe('/api/auth/refresh');
    // A segunda tentativa ja usa o token novo.
    const headers = buscar.mock.calls[2][1].headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer token-b');
    // O refresh token nao aparece em lugar nenhum do corpo: ele vem e volta no
    // cookie httpOnly (ETP15).
    expect(buscar.mock.calls[1][1].body).toBeUndefined();
    expect(buscar.mock.calls[1][1].credentials).toBe('same-origin');
    expect(localStorage.length).toBe(0);
  });

  it('encerra a sessao quando a renovacao falha', async () => {
    const encerrou = vi.fn();
    aoEncerrarSessao(encerrou);

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(resposta({ message: 'expirado' }, 401))
        .mockResolvedValueOnce(resposta({ message: 'invalido' }, 401)),
    );

    await expect(apiFetch('/api/conversas')).rejects.toBeInstanceOf(ApiError);
    expect(encerrou).toHaveBeenCalled();
    expect(obterAccessToken()).toBeNull();
  });

  it('a troca de senha passa a usar o acesso novo na chamada seguinte (Lote 17)', async () => {
    const buscar = vi
      .fn()
      .mockResolvedValueOnce(resposta({ ...sessao, accessToken: 'token-novo' }))
      .mockResolvedValueOnce(resposta([]));
    vi.stubGlobal('fetch', buscar);

    await alterarSenha('temporaria', 'senha-nova-123');
    await apiFetch('/api/conversas');

    expect(buscar.mock.calls[0][0]).toBe('/api/auth/senha');
    const headers = buscar.mock.calls[1][1].headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer token-novo');
  });

  it('traduz a mensagem de erro do servidor', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        resposta({ message: 'Conversa ja esta em atendimento' }, 409),
      ),
    );

    const erro = await apiFetch('/api/fila/x/assumir').catch((e: unknown) => e);

    expect(erro).toBeInstanceOf(ApiError);
    expect((erro as ApiError).status).toBe(409);
    expect((erro as ApiError).message).toBe('Conversa ja esta em atendimento');
  });

  it('junta a lista de mensagens de validacao do class-validator', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(resposta({ message: ['texto vazio', 'texto curto'] }, 400)),
    );

    const erro = await apiFetch('/api/conversas/x/mensagens', {
      method: 'POST',
    }).catch((e: unknown) => e);

    expect((erro as ApiError).message).toBe('texto vazio, texto curto');
  });
});
