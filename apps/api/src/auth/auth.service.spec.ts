import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';
import { Sessao } from './auth.types';
import { DoisFatoresService } from './dois-fatores.service';
import { gerarHashSenha } from './senha';
import {
  BloqueioDeLoginException,
  TentativasDeLoginService,
} from './tentativas.service';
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
    deveTrocarSenha: false,
    totpSegredo: null,
    totpAtivadoEm: null,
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
      deleteMany: jest.fn(),
    },
    acessoManutencao: {
      findUnique: jest.fn(),
      count: jest.fn(),
    },
  };

  // O 2FA tem testes proprios; aqui interessa so que o login sem segundo fator
  // ativo siga entregando sessao direto.
  const doisFatores = {
    ativo: () => false,
    precisaAtivar: () => false,
    exigidoParaGestao: false,
    conferir: jest.fn(),
  };

  const tokens = {
    emitirAccessToken: jest.fn(),
    emitirDesafioDeSegundoFator: jest.fn(),
    verificarDesafioDeSegundoFator: jest.fn(),
  };

  // O limite de tentativas tem testes proprios (limite-tentativas.spec e
  // tentativas.service.spec); aqui interessa so que o login chame o contador.
  const tentativas = {
    registrarFalha: jest.fn().mockResolvedValue(0),
    registrarSucesso: jest.fn().mockResolvedValue(undefined),
  };

  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };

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
      doisFatores as unknown as DoisFatoresService,
      tentativas as unknown as TentativasDeLoginService,
      auditoria as unknown as AuditoriaService,
      config as unknown as ConfigService,
    );

  /** Servico com o 2FA respondendo "ativo" para este usuario. */
  function comDoisFatoresAtivo(confere = true) {
    return new AuthService(
      prisma as unknown as PrismaService,
      tokens as unknown as TokenService,
      {
        ativo: () => true,
        precisaAtivar: () => false,
        exigidoParaGestao: true,
        conferir: jest.fn().mockResolvedValue(confere),
      } as unknown as DoisFatoresService,
      tentativas as unknown as TentativasDeLoginService,
      auditoria as unknown as AuditoriaService,
      config as unknown as ConfigService,
    );
  }

  beforeAll(async () => {
    senhaHash = await gerarHashSenha(SENHA);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    tentativas.registrarFalha.mockResolvedValue(0);
    tokens.emitirAccessToken.mockResolvedValue('access-token');
    prisma.refreshToken.create.mockResolvedValue({});
    prisma.usuario.update.mockResolvedValue({});
    prisma.acessoManutencao.findUnique.mockResolvedValue(null);
    prisma.acessoManutencao.count.mockResolvedValue(0);
    tokens.emitirDesafioDeSegundoFator.mockResolvedValue('desafio-token');
  });

  describe('login', () => {
    it('devolve sessao e registra o ultimo acesso', async () => {
      prisma.usuario.findUnique.mockResolvedValue(usuarioFake(senhaHash));

      const sessao = (await criarServico().login(
        'admin@clinica.local',
        SENHA,
      )) as Sessao;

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

  describe('limite de tentativas (Fase 14.5)', () => {
    const origem = { ip: '203.0.113.7', userAgent: 'painel' };

    it('conta a falha de senha e registra a tentativa na trilha', async () => {
      prisma.usuario.findUnique.mockResolvedValue(usuarioFake(senhaHash));

      await expect(
        criarServico().login('admin@clinica.local', 'errada', origem),
      ).rejects.toThrow(UnauthorizedException);

      expect(tentativas.registrarFalha).toHaveBeenCalledWith(
        expect.objectContaining({ email: 'admin@clinica.local', ...origem }),
      );
      expect(auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({ recurso: 'sessao', statusHttp: 401 }),
      );
    });

    it('conta tambem o e-mail que nao existe, senao o bloqueio denunciaria quem existe', async () => {
      prisma.usuario.findUnique.mockResolvedValue(null);

      await expect(
        criarServico().login('ninguem@clinica.local', SENHA, origem),
      ).rejects.toThrow(UnauthorizedException);

      expect(tentativas.registrarFalha).toHaveBeenCalledWith(
        expect.objectContaining({ email: 'ninguem@clinica.local' }),
      );
      // Sem clinica conhecida nao ha onde gravar — e nao e dado de ninguem.
      expect(auditoria.registrar).not.toHaveBeenCalled();
    });

    it('a tentativa que bloqueia ja responde 429, e nao 401', async () => {
      prisma.usuario.findUnique.mockResolvedValue(usuarioFake(senhaHash));
      tentativas.registrarFalha.mockResolvedValue(900);

      const promessa = criarServico().login(
        'admin@clinica.local',
        'errada',
        origem,
      );

      // Responder 401 aqui esconderia o bloqueio ate a tentativa seguinte.
      await expect(promessa).rejects.toBeInstanceOf(BloqueioDeLoginException);
      await promessa.catch((erro: BloqueioDeLoginException) => {
        expect(erro.getStatus()).toBe(429);
        expect(erro.segundos).toBe(900);
      });

      expect(auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({
          statusHttp: 429,
          detalhes: { bloqueadoPorSegundos: 900 },
        }),
      );
    });

    it('e-mail inexistente que bloqueia responde igual ao que existe', async () => {
      prisma.usuario.findUnique.mockResolvedValue(null);
      tentativas.registrarFalha.mockResolvedValue(900);

      // Status diferente por aqui seria um oraculo de quais e-mails existem.
      await expect(
        criarServico().login('ninguem@clinica.local', SENHA, origem),
      ).rejects.toBeInstanceOf(BloqueioDeLoginException);
    });

    it('o login que da certo zera o contador e entra na trilha', async () => {
      prisma.usuario.findUnique.mockResolvedValue(usuarioFake(senhaHash));

      await criarServico().login('admin@clinica.local', SENHA, origem);

      expect(tentativas.registrarSucesso).toHaveBeenCalledWith({
        email: 'admin@clinica.local',
      });
      expect(auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({
          recurso: 'sessao',
          statusHttp: 200,
          ip: '203.0.113.7',
        }),
      );
    });

    it('senha certa com 2FA pendente ainda nao zera o contador', async () => {
      prisma.usuario.findUnique.mockResolvedValue(usuarioFake(senhaHash));

      await comDoisFatoresAtivo().login('admin@clinica.local', SENHA, origem);

      // Senao acertar a senha limparia o rastro do ataque antes da 2a etapa.
      expect(tentativas.registrarSucesso).not.toHaveBeenCalled();
    });

    it('codigo errado do 2FA conta no desafio, nao so na conta', async () => {
      prisma.usuario.findUnique.mockResolvedValue(usuarioFake(senhaHash));
      tokens.verificarDesafioDeSegundoFator.mockResolvedValue('u1');

      await expect(
        comDoisFatoresAtivo(false).concluirSegundoFator('desafio', '000000', origem),
      ).rejects.toThrow('Codigo invalido');

      expect(tentativas.registrarFalha).toHaveBeenCalledWith(
        expect.objectContaining({
          desafio: 'desafio',
          email: 'admin@clinica.local',
        }),
      );
    });

    it('o 2FA concluido zera conta e desafio', async () => {
      prisma.usuario.findUnique.mockResolvedValue(usuarioFake(senhaHash));
      tokens.verificarDesafioDeSegundoFator.mockResolvedValue('u1');

      await comDoisFatoresAtivo().concluirSegundoFator('desafio', '123456');

      expect(tentativas.registrarSucesso).toHaveBeenCalledWith({
        email: 'admin@clinica.local',
        desafio: 'desafio',
      });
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
      expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({
        where: { usuarioId: 'u1' },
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
    beforeEach(() => {
      prisma.usuario.update.mockResolvedValue(usuarioFake('hash-novo'));
    });

    it('troca a senha e revoga as sessoes existentes', async () => {
      prisma.usuario.findUniqueOrThrow.mockResolvedValue(
        usuarioFake(senhaHash),
      );

      await criarServico().alterarSenha('u1', SENHA, 'nova-senha-123');

      expect(prisma.usuario.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            senhaHash: expect.any(String),
            // Trocar a senha resolve a pendencia de senha temporaria (14.5).
            deveTrocarSenha: false,
          },
        }),
      );
      // Apaga em vez de marcar: o aparelho antigo que voltar nao pode passar por
      // token vazado e derrubar a sessao nova (Lote 17).
      expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({
        where: { usuarioId: 'u1' },
      });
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

    it('devolve uma sessao sem a restricao da senha temporaria (Lote 17)', async () => {
      prisma.usuario.findUniqueOrThrow.mockResolvedValue(
        usuarioFake(senhaHash, { deveTrocarSenha: true }),
      );

      const sessao = await criarServico().alterarSenha(
        'u1',
        SENHA,
        'nova-senha-123',
      );

      expect(sessao.accessToken).toBe('access-token');
      expect(sessao.usuario.deveTrocarSenha).toBe(false);
      expect(tokens.emitirAccessToken).toHaveBeenCalledWith(
        expect.not.objectContaining({ deveTrocarSenha: true }),
      );
    });

    it('a sessao nova nasce depois da revogacao, senao cairia junto', async () => {
      prisma.usuario.findUniqueOrThrow.mockResolvedValue(
        usuarioFake(senhaHash),
      );

      await criarServico().alterarSenha('u1', SENHA, 'nova-senha-123');

      expect(prisma.refreshToken.create).toHaveBeenCalledTimes(1);
      expect(
        prisma.refreshToken.deleteMany.mock.invocationCallOrder[0],
      ).toBeLessThan(prisma.refreshToken.create.mock.invocationCallOrder[0]);
    });

    it('gestor sem 2FA sai da senha temporaria ainda preso ao 2FA', async () => {
      prisma.usuario.findUniqueOrThrow.mockResolvedValue(
        usuarioFake(senhaHash, { deveTrocarSenha: true }),
      );

      const servico = new AuthService(
        prisma as unknown as PrismaService,
        tokens as unknown as TokenService,
        {
          ...doisFatores,
          precisaAtivar: () => true,
          exigidoParaGestao: true,
        } as unknown as DoisFatoresService,
        tentativas as unknown as TentativasDeLoginService,
        auditoria as unknown as AuditoriaService,
        config as unknown as ConfigService,
      );
      const sessao = await servico.alterarSenha('u1', SENHA, 'nova-senha-123');

      expect(sessao.usuario.precisa2fa).toBe(true);
      expect(tokens.emitirAccessToken).toHaveBeenCalledWith(
        expect.objectContaining({ precisa2fa: true }),
      );
    });

    it.each([
      ['conta desativada', { ativo: false }],
      ['empresa inativa', { clinica: { ativa: false } }],
    ])('%s nao ganha sessao nova pela troca de senha', async (_caso, dados) => {
      prisma.usuario.findUniqueOrThrow.mockResolvedValue(
        usuarioFake(senhaHash, dados),
      );

      await expect(
        criarServico().alterarSenha('u1', SENHA, 'nova-senha-123'),
      ).rejects.toThrow('Usuario inativo');
      expect(prisma.usuario.update).not.toHaveBeenCalled();
      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
    });

    it('manutencao vencida tambem nao se prorroga trocando a senha', async () => {
      prisma.usuario.findUniqueOrThrow.mockResolvedValue(
        usuarioFake(senhaHash),
      );
      prisma.acessoManutencao.findUnique.mockResolvedValue({
        encerradoEm: null,
        expiraEm: new Date(Date.now() - 1000),
      });

      await expect(
        criarServico().alterarSenha('u1', SENHA, 'nova-senha-123'),
      ).rejects.toThrow(/manutencao expirado/);
      expect(prisma.usuario.update).not.toHaveBeenCalled();
    });
  });

  describe('segundo fator (ETP15)', () => {

    it('login com 2FA ativo devolve desafio, nao sessao', async () => {
      prisma.usuario.findUnique.mockResolvedValue(usuarioFake(senhaHash));

      const resultado = await comDoisFatoresAtivo().login(
        'admin@clinica.local',
        SENHA,
      );

      expect(resultado).toEqual({
        desafio: 'desafio-token',
        expiraEmSegundos: expect.any(Number),
      });
      // Nenhuma sessao e gravada antes do segundo fator.
      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
    });

    it('senha errada nem chega a emitir desafio', async () => {
      prisma.usuario.findUnique.mockResolvedValue(usuarioFake(senhaHash));

      await expect(
        comDoisFatoresAtivo().login('admin@clinica.local', 'errada'),
      ).rejects.toThrow(UnauthorizedException);
      expect(tokens.emitirDesafioDeSegundoFator).not.toHaveBeenCalled();
    });

    it('codigo correto abre a sessao', async () => {
      tokens.verificarDesafioDeSegundoFator.mockResolvedValue('u1');
      prisma.usuario.findUnique.mockResolvedValue(usuarioFake(senhaHash));

      const sessao = await comDoisFatoresAtivo().concluirSegundoFator(
        'desafio-token',
        '123456',
      );

      expect(sessao.accessToken).toBe('access-token');
      expect(prisma.usuario.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { ultimoLoginEm: expect.any(Date) } }),
      );
    });

    it('codigo errado nao abre sessao', async () => {
      tokens.verificarDesafioDeSegundoFator.mockResolvedValue('u1');
      prisma.usuario.findUnique.mockResolvedValue(usuarioFake(senhaHash));

      await expect(
        comDoisFatoresAtivo(false).concluirSegundoFator('desafio-token', '000000'),
      ).rejects.toThrow(UnauthorizedException);
      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
    });
  });

  describe('acesso de manutencao (ETP15)', () => {
    it('concessao vencida nao loga, mesmo com a senha certa', async () => {
      prisma.usuario.findUnique.mockResolvedValue(usuarioFake(senhaHash));
      prisma.acessoManutencao.findUnique.mockResolvedValue({
        encerradoEm: null,
        expiraEm: new Date(Date.now() - 1000),
      });

      await expect(
        criarServico().login('admin@clinica.local', SENHA),
      ).rejects.toThrow(/manutencao expirado/);
    });

    it('concessao encerrada a mao tambem nao loga', async () => {
      prisma.usuario.findUnique.mockResolvedValue(usuarioFake(senhaHash));
      prisma.acessoManutencao.findUnique.mockResolvedValue({
        encerradoEm: new Date(),
        expiraEm: new Date(Date.now() + 3_600_000),
      });

      await expect(
        criarServico().login('admin@clinica.local', SENHA),
      ).rejects.toThrow(UnauthorizedException);
    });
  });
});
