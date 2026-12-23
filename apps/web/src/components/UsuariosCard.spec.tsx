import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UsuarioDaEquipe } from '../types';
import { UsuariosCard } from './UsuariosCard';

vi.mock('../lib/api', async () => {
  const real = await vi.importActual<typeof import('../lib/api')>('../lib/api');

  return {
    ...real,
    listarEquipe: vi.fn(),
    resetarSenhaDeUsuario: vi.fn(),
    liberarBloqueioDeUsuario: vi.fn(),
    listarUnidades: vi.fn(),
    definirUnidadesDoUsuario: vi.fn(),
    cadastrarNaEquipe: vi.fn(),
  };
});

const api = await import('../lib/api');

function usuario(parcial: Partial<UsuarioDaEquipe> = {}): UsuarioDaEquipe {
  return {
    id: 'usuario-1',
    nome: 'Ana Atendente',
    email: 'ana@clinica.local',
    papel: 'ATENDENTE',
    ativo: true,
    clinicaId: 'clinica-1',
    doisFatoresAtivo: false,
    precisa2fa: false,
    deveTrocarSenha: false,
    unidadeIds: [],
    operador: false,
    bloqueadoPorSegundos: 0,
    ...parcial,
  };
}

describe('UsuariosCard — reset de senha e bloqueio (Fase 14.5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.listarEquipe).mockResolvedValue([usuario()]);
    vi.mocked(api.listarUnidades).mockResolvedValue([]);
    vi.mocked(api.resetarSenhaDeUsuario).mockResolvedValue({
      senhaTemporaria: 'senha-temp-1',
    });
  });

  it('só o admin vê o botão de resetar', async () => {
    render(<UsuariosCard />);

    await screen.findByText(/Ana Atendente/);
    expect(
      screen.queryByRole('button', { name: 'Resetar senha' }),
    ).not.toBeInTheDocument();
  });

  it('mostra o papel em palavras de qualquer ramo (Lote 7)', async () => {
    vi.mocked(api.listarEquipe).mockResolvedValue([
      usuario(),
      usuario({ id: 'prof-1', nome: 'Caio Silva', papel: 'DENTISTA' }),
    ]);
    render(<UsuariosCard />);

    await screen.findByText(/Caio Silva/);
    expect(screen.getByText('Atendente')).toBeInTheDocument();
    expect(screen.getByText('Profissional')).toBeInTheDocument();
    expect(screen.queryByText(/DENTISTA|Dentista/)).not.toBeInTheDocument();
  });

  it('mostra a senha temporária uma única vez', async () => {
    render(<UsuariosCard ehAdmin />);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Resetar senha' }),
    );

    expect(await screen.findByText('senha-temp-1')).toBeInTheDocument();
    expect(api.resetarSenhaDeUsuario).toHaveBeenCalledWith('usuario-1');

    await userEvent.click(screen.getByRole('button', { name: 'Já anotei' }));
    await waitFor(() =>
      expect(screen.queryByText('senha-temp-1')).not.toBeInTheDocument(),
    );
  });

  it('marca quem está com senha temporária pendente', async () => {
    vi.mocked(api.listarEquipe).mockResolvedValue([
      usuario({ deveTrocarSenha: true }),
    ]);

    render(<UsuariosCard ehAdmin />);

    expect(await screen.findByText('senha temporária')).toBeInTheDocument();
  });

  it('usuário desativado não oferece reset', async () => {
    vi.mocked(api.listarEquipe).mockResolvedValue([usuario({ ativo: false })]);

    render(<UsuariosCard ehAdmin />);

    await screen.findByText(/Ana Atendente/);
    expect(
      screen.queryByRole('button', { name: 'Resetar senha' }),
    ).not.toBeInTheDocument();
  });

  it('mostra o erro quando o servidor recusa', async () => {
    vi.mocked(api.resetarSenhaDeUsuario).mockRejectedValue(
      new api.ApiError(403, 'Use a troca de senha para alterar a sua propria'),
    );

    render(<UsuariosCard ehAdmin />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Resetar senha' }),
    );

    expect(
      await screen.findByText(/Use a troca de senha/),
    ).toBeInTheDocument();
  });

  describe('bloqueio por tentativas de login (item 5)', () => {
    it('mostra quanto falta e oferece a liberação', async () => {
      vi.mocked(api.listarEquipe).mockResolvedValue([
        usuario({ bloqueadoPorSegundos: 540 }),
      ]);

      render(<UsuariosCard ehAdmin />);

      // 540s arredonda para cima, igual à mensagem que o servidor mostra.
      expect(await screen.findByText('bloqueado por 9 min')).toBeInTheDocument();

      await userEvent.click(
        screen.getByRole('button', { name: 'Liberar acesso' }),
      );

      expect(api.liberarBloqueioDeUsuario).toHaveBeenCalledWith('usuario-1');
    });

    it('recarrega a lista depois de liberar', async () => {
      vi.mocked(api.listarEquipe)
        .mockResolvedValueOnce([usuario({ bloqueadoPorSegundos: 540 })])
        .mockResolvedValueOnce([usuario()]);
      vi.mocked(api.liberarBloqueioDeUsuario).mockResolvedValue(undefined);

      render(<UsuariosCard ehAdmin />);
      await userEvent.click(
        await screen.findByRole('button', { name: 'Liberar acesso' }),
      );

      await waitFor(() =>
        expect(
          screen.queryByRole('button', { name: 'Liberar acesso' }),
        ).not.toBeInTheDocument(),
      );
    });

    it('supervisor também libera, mesmo sem poder resetar senha', async () => {
      vi.mocked(api.listarEquipe).mockResolvedValue([
        usuario({ bloqueadoPorSegundos: 60 }),
      ]);

      render(<UsuariosCard />);

      expect(
        await screen.findByRole('button', { name: 'Liberar acesso' }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Resetar senha' }),
      ).not.toBeInTheDocument();
    });

    it('quem não está bloqueado não mostra o botão', async () => {
      render(<UsuariosCard ehAdmin />);

      await screen.findByText(/Ana Atendente/);
      expect(
        screen.queryByRole('button', { name: 'Liberar acesso' }),
      ).not.toBeInTheDocument();
    });
  });
});

describe('UsuariosCard — unidades de quem atende (Lote 5)', () => {
  const unidade = (id: string, nome: string) => ({
    id,
    nome,
    codigo: nome.toLowerCase(),
    endereco: null,
    latitude: null,
    longitude: null,
    ativa: true,
    ordem: 0,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.listarEquipe).mockResolvedValue([
      usuario({ unidadeIds: ['u2'] }),
      usuario({ id: 'admin-1', nome: 'Bia Admin', papel: 'ADMIN' }),
    ]);
    vi.mocked(api.listarUnidades).mockResolvedValue([
      unidade('u1', 'Centro'),
      unidade('u2', 'Zona Sul'),
    ]);
    vi.mocked(api.definirUnidadesDoUsuario).mockResolvedValue(
      usuario({ unidadeIds: ['u1', 'u2'] }),
    );
  });

  it('mostra as unidades de cada pessoa; admin ve todas', async () => {
    render(<UsuariosCard />);

    expect(await screen.findByText(/Unidades: Zona Sul/)).toBeInTheDocument();
    expect(
      screen.getByText(/Unidades: todas \(administração\)/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Unidades de/)).not.toBeInTheDocument();
  });

  it('o admin marca as unidades de quem atende', async () => {
    render(<UsuariosCard ehAdmin />);

    await userEvent.click(await screen.findByText('Unidades de Ana Atendente'));
    // O cadastro (Lote 15) tem a propria lista de unidades: olha so a da Ana.
    const daAna = within(
      screen.getByRole('group', { name: 'Unidades que Ana Atendente atende' }),
    );
    expect(daAna.getByLabelText('Zona Sul')).toBeChecked();
    await userEvent.click(daAna.getByLabelText('Centro'));
    await userEvent.click(daAna.getByText('Salvar unidades'));

    await waitFor(() =>
      expect(api.definirUnidadesDoUsuario).toHaveBeenCalledWith('usuario-1', [
        'u2',
        'u1',
      ]),
    );
    // Admin ve todas sempre: nao ha o que marcar para ele.
    expect(screen.queryByText('Unidades de Bia Admin')).not.toBeInTheDocument();
  });

  it('com uma unidade so, o card fica como antes', async () => {
    vi.mocked(api.listarUnidades).mockResolvedValue([unidade('u1', 'Centro')]);
    render(<UsuariosCard ehAdmin />);

    await screen.findByText(/Ana Atendente/);
    expect(screen.queryByText(/Unidades:/)).not.toBeInTheDocument();
  });
});

describe('UsuariosCard — cadastro na equipe (Lote 15)', () => {
  const unidade = (id: string, nome: string) => ({
    id,
    nome,
    codigo: nome.toLowerCase(),
    endereco: null,
    latitude: null,
    longitude: null,
    ativa: true,
    ordem: 0,
  });

  const preencher = async (nome: string, email: string) => {
    await userEvent.type(await screen.findByLabelText('Nome'), nome);
    await userEvent.type(screen.getByLabelText(/^E-mail/), email);
  };
  const cadastrar = () =>
    userEvent.click(screen.getByRole('button', { name: 'Cadastrar' }));

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.listarEquipe).mockResolvedValue([usuario()]);
    vi.mocked(api.listarUnidades).mockResolvedValue([]);
    vi.mocked(api.cadastrarNaEquipe).mockResolvedValue({
      usuario: usuario({ id: 'usuario-2', email: 'bruno@empresa.com' }),
      senhaTemporaria: 'senha-nova-1',
    });
  });

  it('só o admin vê o formulário', async () => {
    render(<UsuariosCard />);

    await screen.findByText(/Ana Atendente/);
    expect(screen.queryByText('Nova pessoa')).not.toBeInTheDocument();
  });

  it('cadastra, mostra a senha uma vez, limpa os campos e recarrega', async () => {
    render(<UsuariosCard ehAdmin />);
    await preencher(' Bruno Costa ', 'bruno@empresa.com');
    await cadastrar();

    expect(await screen.findByText('senha-nova-1')).toBeInTheDocument();
    expect(api.cadastrarNaEquipe).toHaveBeenCalledWith({
      nome: 'Bruno Costa',
      email: 'bruno@empresa.com',
      papel: 'ATENDENTE',
      unidadeIds: [],
    });
    expect(screen.getByLabelText('Nome')).toHaveValue('');
    expect(screen.getByLabelText(/^E-mail/)).toHaveValue('');
    expect(api.listarEquipe).toHaveBeenCalledTimes(2);

    await userEvent.click(screen.getByRole('button', { name: 'Já anotei' }));
    expect(screen.queryByText('senha-nova-1')).not.toBeInTheDocument();
  });

  it('rola a tela até a senha, que só aparece uma vez', async () => {
    const rolar = vi.mocked(Element.prototype.scrollIntoView);
    let chegar: (equipe: UsuarioDaEquipe[]) => void = () => undefined;
    const recarregada = new Promise<UsuarioDaEquipe[]>((resolver) => {
      chegar = resolver;
    });
    vi.mocked(api.listarEquipe)
      .mockResolvedValueOnce([usuario()])
      .mockReturnValueOnce(recarregada);
    render(<UsuariosCard ehAdmin />);
    await preencher('Bruno Costa', 'bruno@empresa.com');
    expect(rolar).not.toHaveBeenCalled();
    await cadastrar();
    const senha = await screen.findByText('senha-nova-1');

    expect(rolar).toHaveBeenCalledTimes(1);
    expect(rolar.mock.contexts[0]).toContainElement(senha);

    // A linha nova entra acima e empurra a caixa: rola de novo.
    chegar([usuario(), usuario({ id: 'usuario-2' })]);
    await waitFor(() => expect(rolar).toHaveBeenCalledTimes(2));
  });

  it('explica a função escolhida e manda o papel certo', async () => {
    render(<UsuariosCard ehAdmin />);
    await preencher('Caio Silva', 'caio@empresa.com');
    expect(screen.getByText(/Responde as conversas/)).toBeInTheDocument();

    await userEvent.selectOptions(
      screen.getByLabelText('Função'),
      'Profissional',
    );
    expect(screen.getByText(/Vê a agenda, mas não/)).toBeInTheDocument();
    await cadastrar();

    expect(api.cadastrarNaEquipe).toHaveBeenCalledWith(
      expect.objectContaining({ papel: 'DENTISTA' }),
    );
  });

  it('sem nome ou e-mail, não deixa cadastrar', async () => {
    render(<UsuariosCard ehAdmin />);

    const botao = await screen.findByRole('button', { name: 'Cadastrar' });
    expect(botao).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Nome'), 'Bruno');
    expect(botao).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/^E-mail/), 'b@empresa.com');
    expect(botao).toBeEnabled();
  });

  it('e-mail repetido: mostra o motivo e mantém o que foi digitado', async () => {
    vi.mocked(api.cadastrarNaEquipe).mockRejectedValue(
      new api.ApiError(409, 'Já existe um usuário com esse e-mail'),
    );
    render(<UsuariosCard ehAdmin />);
    await preencher('Bruno Costa', 'ana@clinica.local');
    await cadastrar();

    expect(await screen.findByText(/Já existe um usuário/)).toBeInTheDocument();
    expect(screen.getByLabelText('Nome')).toHaveValue('Bruno Costa');
    expect(screen.getByRole('button', { name: 'Cadastrar' })).toBeEnabled();
  });

  it('com unidades, marca quais atende; administrador vai sem nenhuma', async () => {
    vi.mocked(api.listarUnidades).mockResolvedValue([
      unidade('u1', 'Centro'),
      unidade('u2', 'Zona Sul'),
    ]);
    render(<UsuariosCard ehAdmin />);
    await preencher('Bruno Costa', 'bruno@empresa.com');
    await userEvent.click(await screen.findByLabelText('Zona Sul'));
    await cadastrar();
    await screen.findByText('senha-nova-1');

    expect(api.cadastrarNaEquipe).toHaveBeenLastCalledWith(
      expect.objectContaining({ papel: 'ATENDENTE', unidadeIds: ['u2'] }),
    );

    await preencher('Bia Dona', 'bia@empresa.com');
    await userEvent.click(screen.getByLabelText('Centro'));
    await userEvent.selectOptions(
      screen.getByLabelText('Função'),
      'Administrador',
    );
    expect(screen.queryByLabelText('Centro')).not.toBeInTheDocument();
    await cadastrar();

    await waitFor(() =>
      expect(api.cadastrarNaEquipe).toHaveBeenLastCalledWith(
        expect.objectContaining({ papel: 'ADMIN', unidadeIds: [] }),
      ),
    );
  });
});
