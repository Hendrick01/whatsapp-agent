import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PapelUsuario, Prisma } from '@prisma/client';
import { DoisFatoresService } from '../auth/dois-fatores.service';
import { UsuarioAutenticado } from '../auth/auth.types';
import { conferirSenha } from '../auth/senha';
import { TentativasDeLoginService } from '../auth/tentativas.service';
import { FilaService } from '../fila/fila.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { UnidadesService } from '../unidades/unidades.service';
import { UsuariosService } from './usuarios.service';

const CLINICA = 'clinica-1';

const admin: UsuarioAutenticado = {
  id: 'admin-1',
  clinicaId: CLINICA,
  papel: PapelUsuario.ADMIN,
  email: 'admin@clinica.local',
};

function usuarioFake(sobrescreve: Record<string, unknown> = {}) {
  return {
    id: 'usuario-9',
    clinicaId: CLINICA,
    nome: 'Ana Atendente',
    email: 'ana@clinica.local',
    papel: PapelUsuario.ATENDENTE,
    ativo: true,
    deveTrocarSenha: false,
    totpAtivadoEm: null,
    ...sobrescreve,
  };
}

describe('UsuariosService — reset de senha e bloqueio (Fase 14.5)', () => {
  const usuario = {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
    create: jest.fn(),
  };
  const refreshToken = { deleteMany: jest.fn() };
  const prisma = {
    usuario,
    refreshToken,
    $transaction: jest.fn(async (operacoes: unknown[]) => operacoes),
  };
  const doisFatores = { exigidoParaGestao: false };
  const tentativas = {
    bloqueiosPorEmail: jest.fn().mockResolvedValue(new Map()),
    liberarConta: jest.fn().mockResolvedValue(undefined),
  };

  const unidades = {
    conferirIds: jest.fn(async (_clinica: string, ids: string[]) => ids),
  };

  const realtime = {
    atualizarSalasDoUsuario: jest.fn(),
    encerrarConexoes: jest.fn(),
  };
  const fila = { devolverTudoDe: jest.fn() };

  const criar = () =>
    new UsuariosService(
      prisma as unknown as PrismaService,
      doisFatores as unknown as DoisFatoresService,
      tentativas as unknown as TentativasDeLoginService,
      unidades as unknown as UnidadesService,
      realtime as unknown as RealtimeGateway,
      fila as unknown as FilaService,
    );

  beforeEach(() => {
    jest.clearAllMocks();
    usuario.findFirst.mockResolvedValue(usuarioFake());
    usuario.findMany.mockResolvedValue([usuarioFake()]);
    usuario.update.mockResolvedValue(usuarioFake());
    tentativas.bloqueiosPorEmail.mockResolvedValue(new Map());
  });

  it('devolve a senha temporaria uma unica vez, gerada pelo servidor', async () => {
    const { senhaTemporaria } = await criar().resetarSenha(admin, 'usuario-9');

    // Gerada aqui, e nao escolhida por quem reseta — mesmo desenho da
    // credencial de manutencao da ETP15.
    expect(senhaTemporaria).toHaveLength(12);
  });

  it('grava o hash da senha entregue, e nao a senha', async () => {
    const { senhaTemporaria } = await criar().resetarSenha(admin, 'usuario-9');

    const { data } = usuario.update.mock.calls[0][0];
    expect(data.senhaHash).not.toBe(senhaTemporaria);
    await expect(conferirSenha(senhaTemporaria, data.senhaHash)).resolves.toBe(
      true,
    );
  });

  it('marca a troca obrigatoria: senha que o admin conhece nao vale para sempre', async () => {
    await criar().resetarSenha(admin, 'usuario-9');

    expect(usuario.update.mock.calls[0][0].data.deveTrocarSenha).toBe(true);
  });

  it('derruba as sessoes abertas do usuario', async () => {
    await criar().resetarSenha(admin, 'usuario-9');

    // Apagadas: marcadas como revogadas, a aba antiga passaria por token vazado
    // e derrubaria a sessao nova (Lote 17).
    expect(refreshToken.deleteMany).toHaveBeenCalledWith({
      where: { usuarioId: 'usuario-9' },
    });
  });

  it('recusa resetar a propria senha', async () => {
    // Permitir daria a um token roubado o poder de trocar a senha sem conhecer
    // a antiga; a troca normal (`/api/auth/senha`) exige a atual.
    usuario.findFirst.mockResolvedValue(usuarioFake({ id: admin.id }));

    await expect(criar().resetarSenha(admin, admin.id)).rejects.toThrow(
      ForbiddenException,
    );
    expect(usuario.update).not.toHaveBeenCalled();
  });

  it('nao alcanca usuario de outra clinica', async () => {
    usuario.findFirst.mockResolvedValue(null);

    await expect(criar().resetarSenha(admin, 'de-outra')).rejects.toThrow(
      NotFoundException,
    );
  });

  describe('bloqueio de login (Fase 14.5, item 5)', () => {
    it('a lista da equipe mostra quem esta bloqueado', async () => {
      usuario.findMany.mockResolvedValue([
        usuarioFake(),
        usuarioFake({ id: 'usuario-8', email: 'bruno@clinica.local' }),
      ]);
      tentativas.bloqueiosPorEmail.mockResolvedValue(
        new Map([['ana@clinica.local', 540]]),
      );

      const equipe = await criar().listar(admin);

      expect(equipe[0].bloqueadoPorSegundos).toBe(540);
      expect(equipe[1].bloqueadoPorSegundos).toBe(0);
    });

    it('libera a conta pelo e-mail do alvo', async () => {
      await criar().liberarBloqueio(admin, 'usuario-9');

      expect(tentativas.liberarConta).toHaveBeenCalledWith('ana@clinica.local');
    });

    it('nao libera usuario de outra clinica', async () => {
      usuario.findFirst.mockResolvedValue(null);

      await expect(criar().liberarBloqueio(admin, 'de-outra')).rejects.toThrow(
        NotFoundException,
      );
      expect(tentativas.liberarConta).not.toHaveBeenCalled();
    });
  });

  describe('cadastro na equipe (Lote 15)', () => {
    const nova = {
      nome: ' Bruno Costa ',
      email: ' Bruno@Empresa.COM ',
      papel: PapelUsuario.ATENDENTE,
    };

    beforeEach(() => {
      usuario.create.mockImplementation(async ({ data }) =>
        usuarioFake({ id: 'usuario-10', ...data }),
      );
    });

    it('gera a senha, grava so o hash e obriga a troca', async () => {
      const { usuario: criado, senhaTemporaria } = await criar().criar(
        admin,
        nova,
      );

      const { data } = usuario.create.mock.calls[0][0];
      expect(senhaTemporaria).toHaveLength(12);
      expect(data.senhaHash).not.toContain(senhaTemporaria);
      await expect(
        conferirSenha(senhaTemporaria, data.senhaHash),
      ).resolves.toBe(true);
      expect(data.deveTrocarSenha).toBe(true);
      expect(criado.deveTrocarSenha).toBe(true);
    });

    it('cadastra na empresa de quem esta logado, com nome e e-mail limpos', async () => {
      await criar().criar(admin, { ...nova, unidadeIds: ['u-1'] });

      expect(unidades.conferirIds).toHaveBeenCalledWith(CLINICA, ['u-1']);
      expect(usuario.create.mock.calls[0][0].data).toMatchObject({
        clinicaId: CLINICA,
        nome: 'Bruno Costa',
        email: 'bruno@empresa.com',
        papel: PapelUsuario.ATENDENTE,
        unidadeIds: ['u-1'],
      });
    });

    it('e-mail repetido vira aviso claro', async () => {
      usuario.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('unique', {
          code: 'P2002',
          clientVersion: 'x',
        }),
      );

      await expect(criar().criar(admin, nova)).rejects.toThrow(
        new ConflictException('Já existe um usuário com esse e-mail'),
      );
    });
  });

  describe('desativar e corrigir (Lote 16)', () => {
    /** O banco devolve o cadastro ja com o que mudou. */
    beforeEach(() => {
      usuario.update.mockImplementation(async ({ data }) => usuarioFake(data));
      fila.devolverTudoDe.mockResolvedValue(2);
    });

    it('desativar: revoga a sessao, derruba o painel e devolve as conversas, nessa ordem', async () => {
      const passos: string[] = [];
      refreshToken.deleteMany.mockImplementationOnce(async () =>
        passos.push('revoga'),
      );
      realtime.encerrarConexoes.mockImplementationOnce(() =>
        passos.push('derruba'),
      );
      fila.devolverTudoDe.mockImplementationOnce(async () => {
        passos.push('devolve');
        return 2;
      });

      const editado = await criar().atualizar(admin, 'usuario-9', {
        ativo: false,
      });

      // Revogar antes de derrubar: o painel tenta renovar assim que cai.
      expect(passos).toEqual(['revoga', 'derruba', 'devolve']);
      expect(realtime.encerrarConexoes).toHaveBeenCalledWith(
        'usuario-9',
        'conta desativada',
      );
      expect(fila.devolverTudoDe).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'usuario-9', clinicaId: CLINICA }),
        'o acesso de Ana Atendente foi desativado',
      );
      expect(editado).toMatchObject({ ativo: false, conversasDevolvidas: 2 });
    });

    it('a fila falhar nao desfaz a desativacao', async () => {
      fila.devolverTudoDe.mockRejectedValue(new Error('banco fora'));

      await expect(
        criar().atualizar(admin, 'usuario-9', { ativo: false }),
      ).resolves.toMatchObject({ ativo: false, conversasDevolvidas: 0 });
      expect(refreshToken.deleteMany).toHaveBeenCalled();
    });

    it('reativar so devolve o acesso', async () => {
      usuario.findFirst.mockResolvedValue(usuarioFake({ ativo: false }));

      await criar().atualizar(admin, 'usuario-9', { ativo: true });

      expect(usuario.update.mock.calls[0][0].data).toEqual({ ativo: true });
      expect(realtime.encerrarConexoes).not.toHaveBeenCalled();
      expect(fila.devolverTudoDe).not.toHaveBeenCalled();
    });

    it('corrige o e-mail, limpo, sem mexer na senha nem na sessao', async () => {
      const editado = await criar().atualizar(admin, 'usuario-9', {
        email: ' Ana.Certa@Empresa.COM ',
      });

      expect(usuario.update.mock.calls[0][0].data).toEqual({
        email: 'ana.certa@empresa.com',
      });
      expect(editado.email).toBe('ana.certa@empresa.com');
      expect(refreshToken.deleteMany).not.toHaveBeenCalled();
      expect(realtime.encerrarConexoes).not.toHaveBeenCalled();
    });

    it('e-mail de outra pessoa vira aviso claro', async () => {
      usuario.update.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('unique', {
          code: 'P2002',
          clientVersion: 'x',
        }),
      );

      await expect(
        criar().atualizar(admin, 'usuario-9', { email: 'b@empresa.com' }),
      ).rejects.toThrow(
        new ConflictException('Já existe um usuário com esse e-mail'),
      );
    });

    it('nova funcao reconecta o painel; so devolve conversas quem deixou de atender', async () => {
      await criar().atualizar(admin, 'usuario-9', {
        papel: PapelUsuario.SUPERVISOR,
      });
      expect(realtime.encerrarConexoes).toHaveBeenCalledWith(
        'usuario-9',
        'função alterada',
      );
      expect(fila.devolverTudoDe).not.toHaveBeenCalled();

      await criar().atualizar(admin, 'usuario-9', {
        papel: PapelUsuario.DENTISTA,
      });
      expect(fila.devolverTudoDe).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'usuario-9' }),
        'Ana Atendente mudou de função e não atende mais as conversas',
      );
      expect(refreshToken.deleteMany).not.toHaveBeenCalled();
    });

    it('mandar a mesma funcao nao derruba ninguem', async () => {
      await criar().atualizar(admin, 'usuario-9', {
        papel: PapelUsuario.ATENDENTE,
      });

      expect(realtime.encerrarConexoes).not.toHaveBeenCalled();
    });

    it.each([
      ['e-mail', { email: 'outro@empresa.com' }],
      ['funcao', { papel: PapelUsuario.ATENDENTE }],
      ['situacao', { ativo: false }],
    ])('ninguem muda o proprio %s', async (_campo, dto) => {
      usuario.findFirst.mockResolvedValue(usuarioFake({ id: admin.id }));

      await expect(criar().atualizar(admin, admin.id, dto)).rejects.toThrow(
        ForbiddenException,
      );
      expect(usuario.update).not.toHaveBeenCalled();
    });

    it('o proprio nome pode', async () => {
      usuario.findFirst.mockResolvedValue(usuarioFake({ id: admin.id }));

      await criar().atualizar(admin, admin.id, { nome: 'Dona Bia' });

      expect(usuario.update).toHaveBeenCalled();
    });
  });

  describe('unidades de quem atende (Lote 5)', () => {
    it('grava as unidades conferidas na clinica de quem edita', async () => {
      usuario.update.mockResolvedValue(usuarioFake({ unidadeIds: ['u-1'] }));

      const editado = await criar().atualizar(admin, 'usuario-9', {
        unidadeIds: ['u-1'],
      });

      expect(unidades.conferirIds).toHaveBeenCalledWith(CLINICA, ['u-1']);
      expect(usuario.update.mock.calls[0][0].data).toEqual({
        unidadeIds: ['u-1'],
      });
      expect(editado.unidadeIds).toEqual(['u-1']);
      // O painel aberto da pessoa troca de sala na hora.
      expect(realtime.atualizarSalasDoUsuario).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'usuario-9', unidadeIds: ['u-1'] }),
      );
    });

    it('sem o campo, nao mexe nas unidades', async () => {
      await criar().atualizar(admin, 'usuario-9', { nome: 'Ana Souza' });

      expect(unidades.conferirIds).not.toHaveBeenCalled();
      expect(usuario.update.mock.calls[0][0].data).toEqual({
        nome: 'Ana Souza',
      });
      expect(realtime.atualizarSalasDoUsuario).not.toHaveBeenCalled();
    });

    it('unidade de outra clinica barra a edicao', async () => {
      unidades.conferirIds.mockRejectedValueOnce(new Error('Unidade não encontrada'));

      await expect(
        criar().atualizar(admin, 'usuario-9', { unidadeIds: ['de-outra'] }),
      ).rejects.toThrow('Unidade não encontrada');
      expect(usuario.update).not.toHaveBeenCalled();
    });
  });
});
