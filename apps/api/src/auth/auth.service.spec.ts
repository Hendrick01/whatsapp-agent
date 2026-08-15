import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';
import { gerarHashSenha } from './senha';
import { TokenService } from './token.service';

const SENHA = 'senha-correta';

function usuarioFake(
  senhaHash: string,
  sobrescreve: Record<string, unknown> = {},
) {
  return {
    id: 'u1',
    clinicaId: 'c1',
    nome: 'Administrador',
    email: 'admin@clinica.local',
    senhaHash,
    papel: PapelUsuario.ADMIN,
    ativo: true,
    ultimoLoginEm: null,
    criadoEm: new Date(),
    atualizadoEm: new Date(),
    clinica: { ativa: true },
    ...sobrescreve,
  };
}

describe('AuthService', () => {
  let senhaHash: string;

  const prisma = {
    usuario: {
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
    },
    refreshToken: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  };

  const tokens = { emitirAccessToken: jest.fn() };

  const config = {
    getOrThrow: () => ({
      secret: 'x'.repeat(32),
      accessExpiresInMinutes: 15,
      refreshExpiresInDays: 7,
    }),
  };

  const criarServico = () =>
    new AuthService(
      prisma as unknown as PrismaService,
      tokens as unknown as TokenService,
      config as unknown as ConfigService,
    );

  beforeAll(async () => {
    senhaHash = await gerarHashSenha(SENHA);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    tokens.emitirAccessToken.mockResolvedValue('access-token');
    prisma.refreshToken.create.mockResolvedValue({});
    prisma.usuario.update.mockResolvedValue({});
  });

  describe('login', () => {
    it('devolve sessao e registra o ultimo acesso', async () => {
      prisma.usuario.findUnique.mockResolvedValue(usuarioFake(senhaHash));

      const sessao = await criarServico().login('admin@clinica.local', SENHA);

      expect(sessao.accessToken).toBe('access-token');
      expect(sessao.refreshToken).toHaveLength(96); // 48 bytes em hex
      expect(sessao.usuario).toMatchObject({
        email: 'admin@clinica.local',
        papel: PapelUsuario.ADMIN,
      });
      // O hash da senha nunca pode sair no payload da sessao.
      expect(JSON.stringify(sessao)).not.toContain(senhaHash);
      expect(prisma.usuario.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { ultimoLoginEm: expect.any(Date) } }),
      );
    });

    it('normaliza o e-mail antes de buscar', async () => {
      prisma.usuario.findUnique.mockResolvedValue(usuarioFake(senhaHash));

      await criarServico().login('  Admin@Clinica.Local ', SENHA);

      expect(prisma.usuario.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { email: 'admin@clinica.local' } }),
      );
    });

    it('recusa senha errada', async () => {
      prisma.usuario.findUnique.mockResolvedValue(usuarioFake(senhaHash));

      await expect(
        criarServico().login('admin@clinica.local', 'errada'),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('recusa e-mail inexistente com a mesma mensagem, sem vazar existencia', async () => {
      prisma.usuario.findUnique.mockResolvedValue(null);

      await expect(
        criarServico().login('ninguem@clinica.local', SENHA),
      ).rejects.toThrow('E-mail ou senha invalidos');
    });

    it('recusa usuario desativado', async () => {
      prisma.usuario.findUnique.mockResolvedValue(
        usuarioFake(senhaHash, { ativo: false }),
      );

      await expect(
        criarServico().login('admin@clinica.local', SENHA),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('recusa quando a clinica esta inativa', async () => {
      prisma.usuario.findUnique.mockResolvedValue(
        usuarioFake(senhaHash, { clinica: { ativa: false } }),
      );

      await expect(
        criarServico().login('admin@clinica.local', SENHA),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('renovar', () => {
    const registroValido = (sobrescreve: Record<string, unknown> = {}) => ({
      id: 'rt1',
      usuarioId: 'u1',
      revogadoEm: null,
      expiraEm: new Date(Date.now() + 60_000),
      usuario: usuarioFake('hash-irrelevante'),
      ...sobrescreve,
    });

    it('rotaciona o token revogando o anterior', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue(registroValido());

      const sessao = await criarServico().renovar('token-antigo');

      expect(prisma.refreshToken.update).toHaveBeenCalledWith({
        where: { id: 'rt1' },
        data: { revogadoEm: expect.any(Date) },
      });
      expect(prisma.refreshToken.create).toHaveBeenCalled();
      expect(sessao.refreshToken).not.toBe('token-antigo');
    });

    it('recusa token desconhecido', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue(null);

      await expect(criarServico().renovar('qualquer')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('trata reuso de token revogado como vazamento e derruba todas as sessoes', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue(
        registroValido({ revogadoEm: new Date() }),
      );

      await expect(criarServico().renovar('token-reusado')).rejects.toThrow(
        UnauthorizedException,
      );
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { usuarioId: 'u1', revogadoEm: null },
        data: { revogadoEm: expect.any(Date) },
      });
    });

    it('recusa token expirado', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue(
        registroValido({ expiraEm: new Date(Date.now() - 1000) }),
      );

      await expect(criarServico().renovar('token-velho')).rejects.toThrow(
        'Refresh token expirado',
      );
    });

    it('recusa quando o usuario foi desativado depois do login', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue(
        registroValido({
          usuario: usuarioFake('hash', { ativo: false }),
        }),
      );

      await expect(criarServico().renovar('token')).rejects.toThrow(
        'Usuario inativo',
      );
    });
  });

  describe('alterarSenha', () => {
    it('troca a senha e revoga as sessoes existentes', async () => {
      prisma.usuario.findUniqueOrThrow.mockResolvedValue(
        usuarioFake(senhaHash),
      );

      await criarServico().alterarSenha('u1', SENHA, 'nova-senha-123');

      expect(prisma.usuario.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { senhaHash: expect.any(String) },
        }),
      );
      expect(prisma.refreshToken.updateMany).toHaveBeenCalled();
    });

    it('recusa quando a senha atual esta errada', async () => {
      prisma.usuario.findUniqueOrThrow.mockResolvedValue(
        usuarioFake(senhaHash),
      );

      await expect(
        criarServico().alterarSenha('u1', 'errada', 'nova-senha-123'),
      ).rejects.toThrow('Senha atual incorreta');
      expect(prisma.usuario.update).not.toHaveBeenCalled();
    });
  });
});
