import { act, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RealtimeProvider } from './RealtimeContext';

const socket = vi.hoisted(() => {
  const ouvintes = new Map<string, (payload: unknown) => void>();

  return {
    ouvintes,
    on: vi.fn((evento: string, ouvinte: (payload: unknown) => void) => {
      ouvintes.set(evento, ouvinte);
    }),
    off: vi.fn(),
    connect: vi.fn(),
    close: vi.fn(),
  };
});

vi.mock('socket.io-client', () => ({ io: () => socket }));
vi.mock('../lib/api', () => ({
  obterAccessToken: vi.fn(),
  renovarSessao: vi.fn(),
}));

const api = await import('../lib/api');

/** O servidor derrubou a conexão: conta desativada ou função trocada. */
const derrubar = () =>
  act(() =>
    socket.ouvintes.get('system:unauthorized')?.({ motivo: 'função alterada' }),
  );

describe('RealtimeProvider — conexão derrubada pelo servidor (Lote 16)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('com a sessão renovada, reconecta e relê o perfil', async () => {
    vi.mocked(api.renovarSessao).mockResolvedValue(true);
    const aoRenovar = vi.fn().mockResolvedValue(undefined);
    render(
      <RealtimeProvider ativo aoRenovar={aoRenovar}>
        painel
      </RealtimeProvider>,
    );

    derrubar();

    await waitFor(() => expect(aoRenovar).toHaveBeenCalledTimes(1));
    expect(socket.connect).toHaveBeenCalledTimes(1);
  });

  it('conta desativada não renova: nem reconecta nem relê', async () => {
    vi.mocked(api.renovarSessao).mockResolvedValue(false);
    const aoRenovar = vi.fn();
    render(
      <RealtimeProvider ativo aoRenovar={aoRenovar}>
        painel
      </RealtimeProvider>,
    );

    derrubar();
    await vi.mocked(api.renovarSessao).mock.results[0].value;
    await Promise.resolve();

    expect(socket.connect).not.toHaveBeenCalled();
    expect(aoRenovar).not.toHaveBeenCalled();
  });
});
