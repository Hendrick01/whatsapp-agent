import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../lib/api';
import { QrCard } from './QrCard';

vi.mock('../../lib/api', async (original) => ({
  ...(await original<typeof import('../../lib/api')>()),
  obterDivulgacao: vi.fn(),
  gerarQr: vi.fn(),
  listarUnidades: vi.fn(),
}));

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 41 41"><path d="M0 0h41v41H0z"/></svg>';

describe('QrCard (Lote 3)', () => {
  beforeEach(() => {
    vi.mocked(api.obterDivulgacao).mockResolvedValue({
      numero: '551187654321',
      aviso: null,
    });
    vi.mocked(api.gerarQr).mockImplementation(async (url) => ({
      url,
      svg: SVG,
    }));
    vi.mocked(api.listarUnidades).mockResolvedValue([]);
  });

  it('usa o numero registrado na Meta, sem deixar editar', async () => {
    render(<QrCard />);

    const numero = await screen.findByLabelText('Número');
    await waitFor(() => expect(numero).toHaveValue('551187654321'));
    expect(numero).toHaveAttribute('readonly');
    expect(
      screen.getByText(/Como está registrado na Meta/),
    ).toBeInTheDocument();
  });

  it('gera o QR do wa.me com a mensagem pronta e lembra de testar antes de imprimir', async () => {
    render(<QrCard />);
    await waitFor(() =>
      expect(screen.getByLabelText('Número')).toHaveValue('551187654321'),
    );

    const mensagem = screen.getByLabelText('Mensagem que já vem escrita');
    await userEvent.clear(mensagem);
    await userEvent.type(mensagem, 'Oi, vi o cartaz');
    await userEvent.click(screen.getByRole('button', { name: 'Gerar QR' }));

    expect(api.gerarQr).toHaveBeenCalledWith(
      'https://wa.me/551187654321?text=Oi%2C%20vi%20o%20cartaz',
    );
    expect(
      await screen.findByAltText(/QR para https:\/\/wa\.me\/551187654321/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Antes de imprimir/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Baixar PNG' })).toBeEnabled();
  });

  it('sem token, o numero fica editavel e o aviso aparece', async () => {
    vi.mocked(api.obterDivulgacao).mockResolvedValue({
      numero: null,
      aviso: 'Sem token da Meta neste ambiente.',
    });
    render(<QrCard />);

    expect(
      await screen.findByText(/Sem token da Meta neste ambiente/),
    ).toBeInTheDocument();
    const numero = screen.getByLabelText('Número');
    expect(numero).not.toHaveAttribute('readonly');
    expect(screen.getByRole('button', { name: 'Gerar QR' })).toBeDisabled();

    await userEvent.type(numero, '5511987654321');
    expect(screen.getByRole('button', { name: 'Gerar QR' })).toBeEnabled();
  });

  it('canal: so libera com link de canal valido', async () => {
    render(<QrCard />);
    await userEvent.click(
      screen.getByLabelText('O canal do WhatsApp da clínica'),
    );

    const canal = screen.getByLabelText('Link do canal');
    await userEvent.type(canal, 'https://exemplo.com/oferta');
    expect(screen.getByRole('button', { name: 'Gerar QR' })).toBeDisabled();

    await userEvent.clear(canal);
    await userEvent.type(
      canal,
      'https://whatsapp.com/channel/0029VaABCDEFGHIJ12',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Gerar QR' }));

    expect(api.gerarQr).toHaveBeenCalledWith(
      'https://whatsapp.com/channel/0029VaABCDEFGHIJ12',
    );
    expect(screen.getByText(/R\$ 0,32 por pessoa/)).toBeInTheDocument();
  });

  it('recusa logo que nao e imagem', async () => {
    render(<QrCard />);

    await userEvent.upload(
      screen.getByLabelText('Logo (opcional)'),
      new File(['x'], 'logo.pdf', { type: 'application/pdf' }),
      { applyAccept: false },
    );

    expect(
      screen.getByText('Use uma imagem PNG, JPEG, SVG ou WebP'),
    ).toBeInTheDocument();
  });

  it('erro da API aparece no cartao', async () => {
    vi.mocked(api.gerarQr).mockRejectedValue(
      new api.ApiError(400, 'A mensagem pronta passa de 200 caracteres'),
    );
    render(<QrCard />);
    await waitFor(() =>
      expect(screen.getByLabelText('Número')).toHaveValue('551187654321'),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Gerar QR' }));

    expect(
      await screen.findByText('A mensagem pronta passa de 200 caracteres'),
    ).toBeInTheDocument();
  });
});

describe('QrCard: link por unidade (Lote 5)', () => {
  const unidade = (id: string, nome: string, codigo: string, ativa = true) => ({
    id,
    nome,
    codigo,
    endereco: null,
    latitude: null,
    longitude: null,
    ativa,
    ordem: 0,
  });

  beforeEach(() => {
    vi.mocked(api.obterDivulgacao).mockResolvedValue({
      numero: '551187654321',
      aviso: null,
    });
    vi.mocked(api.gerarQr).mockImplementation(async (url) => ({
      url,
      svg: SVG,
    }));
  });

  it('com duas unidades, o link da escolhida leva a marca dela', async () => {
    vi.mocked(api.listarUnidades).mockResolvedValue([
      unidade('u1', 'Centro', 'centro'),
      unidade('u2', 'Zona Sul', 'zona-sul'),
      unidade('u3', 'Antiga', 'antiga', false),
    ]);
    render(<QrCard />);
    await waitFor(() =>
      expect(screen.getByLabelText('Número')).toHaveValue('551187654321'),
    );

    const escolha = await screen.findByLabelText('Unidade');
    expect(screen.queryByRole('option', { name: 'Antiga' })).toBeNull();
    await userEvent.selectOptions(escolha, 'u2');
    expect(screen.getByText(/#zona-sul no fim/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Gerar QR' }));

    expect(api.gerarQr).toHaveBeenCalledWith(
      'https://wa.me/551187654321?text=' +
        encodeURIComponent(
          'Olá! Vi o QR da clínica e quero atendimento. #zona-sul',
        ),
    );
  });

  it('com uma unidade so, nao ha escolha', async () => {
    vi.mocked(api.listarUnidades).mockResolvedValue([
      unidade('u1', 'Centro', 'centro'),
    ]);
    render(<QrCard />);
    await waitFor(() =>
      expect(screen.getByLabelText('Número')).toHaveValue('551187654321'),
    );

    expect(screen.queryByLabelText('Unidade')).not.toBeInTheDocument();
  });
});
