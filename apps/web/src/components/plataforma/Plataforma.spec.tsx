import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmpresaDaPlataforma } from '../../types';
import { enderecoDoNome, Plataforma } from './Plataforma';

vi.mock('../../lib/api', async () => {
  const real = await vi.importActual<typeof import('../../lib/api')>(
    '../../lib/api',
  );

  return {
    ...real,
    listarEmpresas: vi.fn(),
    criarEmpresa: vi.fn(),
    alterarSituacaoDaEmpresa: vi.fn(),
    // Uso e custo (Lote 9) tem os proprios testes; aqui fica carregando.
    obterUsoDoMes: vi.fn(() => new Promise(() => {})),
  };
});

const api = await import('../../lib/api');

const empresa = (extra: Partial<EmpresaDaPlataforma> = {}): EmpresaDaPlataforma => ({
  id: 'e1',
  nome: 'Empresa Modelo',
  slug: 'empresa-modelo',
  ativa: true,
  modeloDoRoteiro: 'GERAL',
  criadoEm: '2026-12-01T12:00:00.000Z',
  usuariosAtivos: 4,
  whatsapp: { phoneNumberId: '109876', wabaId: '2001', tokenProprio: false },
  tetoCustoMetaMes: null,
  ladoALadoDesde: null,
  ...extra,
});

describe('Plataforma (Lote 8)', () => {
  beforeEach(() => {
    vi.mocked(api.listarEmpresas).mockReset();
    vi.mocked(api.criarEmpresa).mockReset();
    vi.mocked(api.alterarSituacaoDaEmpresa).mockReset();
  });

  it('lista as empresas com o WhatsApp de cada uma', async () => {
    vi.mocked(api.listarEmpresas).mockResolvedValue([
      empresa(),
      empresa({
        id: 'e2',
        nome: 'Padaria São João',
        slug: 'padaria-sao-joao',
        ativa: false,
        whatsapp: { phoneNumberId: null, wabaId: null, tokenProprio: false },
      }),
    ]);

    render(<Plataforma />);

    expect(await screen.findByText('Padaria São João')).toBeInTheDocument();
    expect(screen.getByText('Ligado (109876)')).toBeInTheDocument();
    expect(screen.getByText('Não ligado')).toBeInTheDocument();
    expect(screen.getByText('Desativada')).toBeInTheDocument();
  });

  it('marca a empresa lado a lado com a plataforma anterior (Lote 10)', async () => {
    vi.mocked(api.listarEmpresas).mockResolvedValue([
      empresa({ ladoALadoDesde: '2026-12-01T12:00:00.000Z' }),
    ]);

    render(<Plataforma />);

    expect(
      await screen.findByText('Ligado (109876) · lado a lado'),
    ).toBeInTheDocument();
  });

  it('cria a empresa e mostra a senha provisoria uma vez', async () => {
    const usuario = userEvent.setup();
    vi.mocked(api.listarEmpresas).mockResolvedValue([]);
    vi.mocked(api.criarEmpresa).mockResolvedValue({
      empresa: empresa({ id: 'e9', nome: 'Padaria São João' }),
      admin: {
        nome: 'Joana',
        email: 'joana@padaria.com',
        senhaProvisoria: 'Xy7-provisoria',
      },
    });

    render(<Plataforma />);

    const criar = screen.getByRole('button', { name: 'Criar empresa' });
    expect(criar).toBeDisabled();

    await usuario.type(screen.getByLabelText('Nome da empresa'), 'Padaria São João');
    // O endereco sugerido e o mesmo que a API vai gerar.
    expect(screen.getByLabelText('Endereço (opcional)')).toHaveAttribute(
      'placeholder',
      'padaria-sao-joao',
    );
    await usuario.selectOptions(
      screen.getByLabelText('Roteiro padrão do bot'),
      'ODONTOLOGIA',
    );
    await usuario.type(screen.getByLabelText('Nome do administrador'), 'Joana');
    await usuario.type(
      screen.getByLabelText('E-mail do administrador'),
      'joana@padaria.com',
    );
    await usuario.click(criar);

    expect(api.criarEmpresa).toHaveBeenCalledWith({
      nome: 'Padaria São João',
      modeloDoRoteiro: 'ODONTOLOGIA',
      adminNome: 'Joana',
      adminEmail: 'joana@padaria.com',
    });
    expect(await screen.findByText('Xy7-provisoria')).toBeInTheDocument();
    expect(screen.getByLabelText('Nome da empresa')).toHaveValue('');

    await usuario.click(screen.getByRole('button', { name: 'Já anotei' }));
    await waitFor(() =>
      expect(screen.queryByText('Xy7-provisoria')).not.toBeInTheDocument(),
    );
  });

  it('mostra o motivo quando a API recusa', async () => {
    const usuario = userEvent.setup();
    vi.mocked(api.listarEmpresas).mockResolvedValue([]);
    vi.mocked(api.criarEmpresa).mockRejectedValue(
      new api.ApiError(409, 'Esse e-mail já é de um usuário'),
    );

    render(<Plataforma />);

    await usuario.type(screen.getByLabelText('Nome da empresa'), 'Outra');
    await usuario.type(screen.getByLabelText('Nome do administrador'), 'Rui');
    await usuario.type(screen.getByLabelText('E-mail do administrador'), 'rui@x.com');
    await usuario.click(screen.getByRole('button', { name: 'Criar empresa' }));

    expect(
      await screen.findByText('Esse e-mail já é de um usuário'),
    ).toBeInTheDocument();
  });

  it('abre o WhatsApp de uma empresa a partir da lista', async () => {
    const usuario = userEvent.setup();
    vi.mocked(api.listarEmpresas).mockResolvedValue([empresa()]);

    render(<Plataforma />);

    await usuario.click(
      await screen.findByRole('button', { name: 'WhatsApp de Empresa Modelo' }),
    );

    expect(
      screen.getByRole('heading', { name: 'WhatsApp de Empresa Modelo' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Phone number ID')).toHaveValue('109876');

    await usuario.click(screen.getByRole('button', { name: 'Fechar' }));
    expect(screen.queryByLabelText('Phone number ID')).not.toBeInTheDocument();
  });

  it('desativa so depois de confirmar, e reativa direto', async () => {
    const usuario = userEvent.setup();
    vi.mocked(api.listarEmpresas).mockResolvedValue([empresa()]);
    vi.mocked(api.alterarSituacaoDaEmpresa)
      .mockResolvedValueOnce(empresa({ ativa: false }))
      .mockResolvedValueOnce(empresa({ ativa: true }));

    render(<Plataforma clinicaDoOperador="casa-do-operador" />);

    await usuario.click(
      await screen.findByRole('button', { name: 'Desativar Empresa Modelo' }),
    );
    expect(api.alterarSituacaoDaEmpresa).not.toHaveBeenCalled();
    expect(screen.getByText(/Nada é apagado/)).toBeInTheDocument();

    await usuario.click(
      screen.getByRole('button', { name: 'Confirmar: desativar Empresa Modelo' }),
    );
    expect(api.alterarSituacaoDaEmpresa).toHaveBeenCalledWith('e1', false);
    expect(await screen.findByText('Desativada')).toBeInTheDocument();

    await usuario.click(
      screen.getByRole('button', { name: 'Reativar Empresa Modelo' }),
    );
    expect(api.alterarSituacaoDaEmpresa).toHaveBeenLastCalledWith('e1', true);
    expect(await screen.findByText('Ativa')).toBeInTheDocument();
  });

  it('cancelar nao desativa; a empresa do operador nem mostra o botao', async () => {
    const usuario = userEvent.setup();
    vi.mocked(api.listarEmpresas).mockResolvedValue([
      empresa({ id: 'casa-do-operador', nome: 'Casa' }),
      empresa(),
    ]);

    render(<Plataforma clinicaDoOperador="casa-do-operador" />);

    await usuario.click(
      await screen.findByRole('button', { name: 'Desativar Empresa Modelo' }),
    );
    await usuario.click(screen.getByRole('button', { name: 'Cancelar' }));

    expect(api.alterarSituacaoDaEmpresa).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('button', { name: 'Desativar Casa' }),
    ).not.toBeInTheDocument();
  });

  it('mostra a recusa da API na lista', async () => {
    const usuario = userEvent.setup();
    vi.mocked(api.listarEmpresas).mockResolvedValue([empresa({ ativa: false })]);
    vi.mocked(api.alterarSituacaoDaEmpresa).mockRejectedValue(
      new api.ApiError(400, 'A empresa já está ativa'),
    );

    render(<Plataforma />);

    await usuario.click(
      await screen.findByRole('button', { name: 'Reativar Empresa Modelo' }),
    );

    expect(await screen.findByText('A empresa já está ativa')).toBeInTheDocument();
  });

  it('endereco do nome tira acento e simbolos', () => {
    expect(enderecoDoNome('  Café & Cia. Ltda ')).toBe('cafe-cia-ltda');
  });
});
