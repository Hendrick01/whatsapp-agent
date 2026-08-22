import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MensagemDoPainel } from '../../types';
import { Anexo } from './Anexo';

vi.mock('../../lib/api', async () => {
  const real = await vi.importActual<typeof import('../../lib/api')>(
    '../../lib/api',
  );

  return { ...real, baixarArquivoDaMensagem: vi.fn() };
});

const api = await import('../../lib/api');

function mensagem(parcial: Partial<MensagemDoPainel> = {}): MensagemDoPainel {
  return {
    id: 'mensagem-1',
    remetente: 'CLIENTE',
    tipo: 'IMAGEM',
    texto: null,
    arquivoNome: 'dente.jpg',
    arquivoMime: 'image/jpeg',
    arquivoDisponivel: true,
    statusEntrega: 'ENTREGUE',
    erro: null,
    usuarioId: null,
    enviadaEm: new Date().toISOString(),
    ...parcial,
  };
}

describe('Anexo (Fase 15)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.baixarArquivoDaMensagem).mockResolvedValue(
      new Blob(['imagem'], { type: 'image/jpeg' }),
    );
    // jsdom não implementa createObjectURL.
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:falso');
    globalThis.URL.revokeObjectURL = vi.fn();
  });

  it('mostra a imagem depois de baixar com o token', async () => {
    render(<Anexo mensagem={mensagem()} />);

    const img = await screen.findByAltText('dente.jpg');
    expect(img).toHaveAttribute('src', 'blob:falso');
    // O arquivo vem da API autenticada, não de uma URL pública.
    expect(api.baixarArquivoDaMensagem).toHaveBeenCalledWith('mensagem-1');
  });

  it('diz "recebendo" enquanto o download da fila não terminou', () => {
    // Diferente de "não veio": este caso se resolve sozinho em segundos.
    render(<Anexo mensagem={mensagem({ arquivoDisponivel: false })} />);

    expect(screen.getByText(/Recebendo dente\.jpg/)).toBeInTheDocument();
    expect(api.baixarArquivoDaMensagem).not.toHaveBeenCalled();
  });

  it('avisa quando o arquivo não abre', async () => {
    vi.mocked(api.baixarArquivoDaMensagem).mockRejectedValue(
      new api.ApiError(404, 'Arquivo nao disponivel'),
    );

    render(<Anexo mensagem={mensagem()} />);

    expect(
      await screen.findByText(/Não foi possível abrir dente\.jpg/),
    ).toBeInTheDocument();
  });

  it('áudio toca na própria conversa', async () => {
    const { container } = render(
      <Anexo
        mensagem={mensagem({
          tipo: 'AUDIO',
          arquivoMime: 'audio/ogg',
          arquivoNome: 'audio.ogg',
        })}
      />,
    );

    await waitFor(() =>
      expect(container.querySelector('audio')).toBeInTheDocument(),
    );
  });

  it('documento vira link de download com o nome original', async () => {
    render(
      <Anexo
        mensagem={mensagem({
          tipo: 'DOCUMENTO',
          arquivoMime: 'application/pdf',
          arquivoNome: 'exame.pdf',
        })}
      />,
    );

    const link = await screen.findByRole('link', { name: /exame\.pdf/ });
    expect(link).toHaveAttribute('download', 'exame.pdf');
  });

  it('libera o blob ao sair da conversa', async () => {
    const { unmount } = render(<Anexo mensagem={mensagem()} />);

    await screen.findByAltText('dente.jpg');
    unmount();

    // Sem isto o atendente acumula os arquivos do dia inteiro na memória da aba.
    expect(globalThis.URL.revokeObjectURL).toHaveBeenCalledWith('blob:falso');
  });
});
