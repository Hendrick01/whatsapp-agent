import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmpresaDaPlataforma } from '../../types';
import { WhatsappDaEmpresa } from './WhatsappDaEmpresa';

vi.mock('../../lib/api', async () => {
  const real = await vi.importActual<typeof import('../../lib/api')>(
    '../../lib/api',
  );

  return {
    ...real,
    ligarWhatsappDaEmpresa: vi.fn(),
    conferirWhatsappDaEmpresa: vi.fn(),
    definirLadoALado: vi.fn(),
  };
});

const api = await import('../../lib/api');

const empresa = (
  whatsapp: Partial<EmpresaDaPlataforma['whatsapp']> = {},
): EmpresaDaPlataforma => ({
  id: 'e2',
  nome: 'Padaria São João',
  slug: 'padaria-sao-joao',
  ativa: true,
  modeloDoRoteiro: 'GERAL',
  criadoEm: '2026-12-09T12:00:00.000Z',
  usuariosAtivos: 1,
  whatsapp: { phoneNumberId: null, wabaId: null, tokenProprio: false, ...whatsapp },
  tetoCustoMetaMes: null,
  ladoALadoDesde: null,
});

const TOKEN = 'EAAG-token-da-padaria-1234567890';

describe('WhatsappDaEmpresa (Lote 8)', () => {
  beforeEach(() => {
    vi.mocked(api.ligarWhatsappDaEmpresa).mockReset();
    vi.mocked(api.conferirWhatsappDaEmpresa).mockReset();
  });

  it('liga numero, WABA e token, e o token some da tela depois de salvar', async () => {
    const usuario = userEvent.setup();
    const aoSalvar = vi.fn();
    const salva = empresa({
      phoneNumberId: '1098765',
      wabaId: '2001002',
      tokenProprio: true,
    });
    vi.mocked(api.ligarWhatsappDaEmpresa).mockResolvedValue(salva);

    render(
      <WhatsappDaEmpresa empresa={empresa()} aoSalvar={aoSalvar} aoFechar={vi.fn()} />,
    );

    expect(screen.getByLabelText('Token da Meta')).toHaveAttribute(
      'placeholder',
      'Vazio: usa o token da plataforma',
    );

    await usuario.type(screen.getByLabelText('Phone number ID'), '1098765');
    await usuario.type(screen.getByLabelText('WABA ID'), '2001002');
    await usuario.type(screen.getByLabelText('Token da Meta'), TOKEN);
    await usuario.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(api.ligarWhatsappDaEmpresa).toHaveBeenCalledWith('e2', {
      phoneNumberId: '1098765',
      wabaId: '2001002',
      accessToken: TOKEN,
    });
    expect(await screen.findByText('WhatsApp salvo.')).toBeInTheDocument();
    expect(screen.getByLabelText('Token da Meta')).toHaveValue('');
    expect(aoSalvar).toHaveBeenCalledWith(salva);
  });

  it('sem token digitado nao manda token; campos vazios desligam', async () => {
    const usuario = userEvent.setup();
    vi.mocked(api.ligarWhatsappDaEmpresa).mockResolvedValue(empresa());

    render(
      <WhatsappDaEmpresa
        empresa={empresa({ phoneNumberId: '1098765', wabaId: '2001002' })}
        aoSalvar={vi.fn()}
        aoFechar={vi.fn()}
      />,
    );

    await usuario.clear(screen.getByLabelText('Phone number ID'));
    await usuario.clear(screen.getByLabelText('WABA ID'));
    await usuario.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(api.ligarWhatsappDaEmpresa).toHaveBeenCalledWith('e2', {
      phoneNumberId: null,
      wabaId: null,
    });
  });

  it('com token proprio, permite voltar ao da plataforma', async () => {
    const usuario = userEvent.setup();
    vi.mocked(api.ligarWhatsappDaEmpresa).mockResolvedValue(empresa());

    render(
      <WhatsappDaEmpresa
        empresa={empresa({ phoneNumberId: '1098765', tokenProprio: true })}
        aoSalvar={vi.fn()}
        aoFechar={vi.fn()}
      />,
    );

    await usuario.click(
      screen.getByLabelText('Voltar a usar o token da plataforma'),
    );
    expect(screen.getByLabelText('Token da Meta')).toBeDisabled();
    await usuario.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(api.ligarWhatsappDaEmpresa).toHaveBeenCalledWith('e2', {
      phoneNumberId: '1098765',
      wabaId: null,
      removerToken: true,
    });
  });

  it('confere na Meta e mostra cada item com o nivel escrito', async () => {
    const usuario = userEvent.setup();
    vi.mocked(api.conferirWhatsappDaEmpresa).mockResolvedValue([
      { nivel: 'info', texto: 'Conferido com o token da plataforma' },
      { nivel: 'erro', texto: 'token invalido ou expirado' },
    ]);

    render(
      <WhatsappDaEmpresa empresa={empresa()} aoSalvar={vi.fn()} aoFechar={vi.fn()} />,
    );

    await usuario.click(screen.getByRole('button', { name: 'Conferir na Meta' }));

    const lista = await screen.findByRole('list', {
      name: 'Resultado da conferência',
    });
    expect(lista).toHaveTextContent('Erro token invalido ou expirado');
    expect(api.conferirWhatsappDaEmpresa).toHaveBeenCalledWith('e2');
  });

  it('mostra a recusa da API', async () => {
    const usuario = userEvent.setup();
    vi.mocked(api.ligarWhatsappDaEmpresa).mockRejectedValue(
      new api.ApiError(409, 'Esse número já está ligado à empresa Empresa Modelo'),
    );

    render(
      <WhatsappDaEmpresa empresa={empresa()} aoSalvar={vi.fn()} aoFechar={vi.fn()} />,
    );

    await usuario.type(screen.getByLabelText('Phone number ID'), '1098765');
    await usuario.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(
      await screen.findByText('Esse número já está ligado à empresa Empresa Modelo'),
    ).toBeInTheDocument();
  });
  it('liga e desliga o lado a lado com a plataforma anterior (Lote 10)', async () => {
    const usuario = userEvent.setup();
    const aoSalvar = vi.fn();
    const ligada = { ...empresa(), ladoALadoDesde: '2026-12-01T12:00:00.000Z' };
    vi.mocked(api.definirLadoALado).mockResolvedValueOnce(ligada);

    const { rerender } = render(
      <WhatsappDaEmpresa empresa={empresa()} aoSalvar={aoSalvar} aoFechar={vi.fn()} />,
    );

    expect(screen.getByText(/o bot, a IA, as automações e os avisos não mandam/)).toBeInTheDocument();
    await usuario.click(screen.getByRole('button', { name: 'Ligar lado a lado' }));

    expect(api.definirLadoALado).toHaveBeenCalledWith('e2', true);
    expect(aoSalvar).toHaveBeenCalledWith(ligada);
    expect(
      await screen.findByText('Lado a lado ligado: daqui só sai o que a equipe enviar.'),
    ).toBeInTheDocument();

    vi.mocked(api.definirLadoALado).mockResolvedValueOnce(empresa());
    rerender(
      <WhatsappDaEmpresa empresa={ligada} aoSalvar={aoSalvar} aoFechar={vi.fn()} />,
    );
    expect(screen.getByText(/Lado a lado desde 01\/12\/2026/)).toBeInTheDocument();
    await usuario.click(screen.getByRole('button', { name: 'Desligar lado a lado' }));

    expect(api.definirLadoALado).toHaveBeenLastCalledWith('e2', false);
    expect(
      await screen.findByText('Lado a lado desligado: o bot volta a atender.'),
    ).toBeInTheDocument();
  });
});
