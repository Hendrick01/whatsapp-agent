import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/api', async () => {
  const real = await vi.importActual<typeof import('../../lib/api')>(
    '../../lib/api',
  );

  return { ...real, obterSituacaoDaEmpresa: vi.fn() };
});

const api = await import('../../lib/api');
const { AvisoLadoALado } = await import('./AvisoLadoALado');

describe('AvisoLadoALado (Lote 10)', () => {
  beforeEach(() => vi.mocked(api.obterSituacaoDaEmpresa).mockReset());

  it('avisa a equipe enquanto a empresa esta lado a lado', async () => {
    vi.mocked(api.obterSituacaoDaEmpresa).mockResolvedValue({
      ladoALadoDesde: '2026-12-01T12:00:00.000Z',
    });

    render(<AvisoLadoALado />);

    const aviso = await screen.findByRole('note');
    expect(aviso).toHaveTextContent('Lado a lado com a plataforma anterior desde 01/12/2026');
    expect(aviso).toHaveTextContent('Só sai o que a equipe enviar daqui');
  });

  it('atendendo sozinha, nao mostra nada', async () => {
    vi.mocked(api.obterSituacaoDaEmpresa).mockResolvedValue({ ladoALadoDesde: null });

    const { container } = render(<AvisoLadoALado />);
    await vi.waitFor(() => expect(api.obterSituacaoDaEmpresa).toHaveBeenCalled());

    expect(container).toBeEmptyDOMElement();
  });

  it('falha ao ler a situacao nao quebra o painel', async () => {
    vi.mocked(api.obterSituacaoDaEmpresa).mockRejectedValue(new Error('rede'));

    const { container } = render(<AvisoLadoALado />);
    await vi.waitFor(() => expect(api.obterSituacaoDaEmpresa).toHaveBeenCalled());

    expect(container).toBeEmptyDOMElement();
  });
});
