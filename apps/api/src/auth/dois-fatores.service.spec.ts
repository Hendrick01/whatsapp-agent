import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PapelUsuario } from '@prisma/client';
import { CriptoService } from '../cripto/cripto.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  DoisFatoresService,
  hashDoCodigo,
  precisaAtivarDoisFatores,
} from './dois-fatores.service';
import { gerarHashSenha } from './senha';
import { codigoTotp, gerarSegredoTotp } from './totp';

const SENHA = 'senha-do-admin';

describe('DoisFatoresService (ETP15)', () => {
  const usuario = {
    findUniqueOrThrow: jest.fn(),
    update: jest.fn(),
  };
  const codigoRecuperacao = {
    deleteMany: jest.fn(),
    createMany: jest.fn(),
    updateMany: jest.fn(),
    count: jest.fn(),
  };
  const prisma = {
    usuario,
    codigoRecuperacao,
    $transaction: jest.fn(async (operacoes: unknown[]) => operacoes),
  };

  // Cifra "de mentira", so para provar que o servico passa o segredo pelo
  // CriptoService em vez de gravar em claro.
  const cripto = {
    cifrar: (texto: string) => `cifrado(${texto})`,
    decifrar: (valor: string) => valor.replace(/^cifrado\(|\)$/g, ''),
  };

  function criar(exigir2fa = true): DoisFatoresService {
    const config = { getOrThrow: () => ({ exigir2faGestao: exigir2fa }) };

    return new DoisFatoresService(
      prisma as unknown as PrismaService,
      cripto as unknown as CriptoService,
      config as unknown as ConfigService,
    );
  }

  function usuarioFake(sobrescreve: Record<string, unknown> = {}) {
    return {
      id: 'u1',
      email: 'admin@clinica.local',
      papel: PapelUsuario.ADMIN,
      senhaHash: 'hash',
      totpSegredo: null,
      totpAtivadoEm: null,
      clinica: { nome: 'Clinica Modelo' },
      ...sobrescreve,
    };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    usuario.update.mockResolvedValue({});
    codigoRecuperacao.deleteMany.mockResolvedValue({ count: 0 });
    codigoRecuperacao.createMany.mockResolvedValue({ count: 10 });
    codigoRecuperacao.count.mockResolvedValue(10);
  });

  describe('quem e obrigado', () => {
    it('exige de ADMIN e SUPERVISOR sem segundo fator', () => {
      for (const papel of [PapelUsuario.ADMIN, PapelUsuario.SUPERVISOR]) {
        expect(
          precisaAtivarDoisFatores({ papel, totpAtivadoEm: null }, true),
        ).toBe(true);
      }
    });

    it('nao exige de atendente nem de dentista', () => {
      for (const papel of [PapelUsuario.ATENDENTE, PapelUsuario.DENTISTA]) {
        expect(
          precisaAtivarDoisFatores({ papel, totpAtivadoEm: null }, true),
        ).toBe(false);
      }
    });

    it('nao exige de quem ja ativou', () => {
      expect(
        precisaAtivarDoisFatores(
          { papel: PapelUsuario.ADMIN, totpAtivadoEm: new Date() },
          true,
        ),
      ).toBe(false);
    });

    it('desligado por configuracao, nao exige de ninguem', () => {
      expect(
        precisaAtivarDoisFatores(
          { papel: PapelUsuario.ADMIN, totpAtivadoEm: null },
          false,
        ),
      ).toBe(false);
    });
  });

  describe('cadastro', () => {
    it('grava o segredo cifrado e devolve QR e URI', async () => {
      usuario.findUniqueOrThrow.mockResolvedValue(usuarioFake());

      const cadastro = await criar().iniciarCadastro('u1');

      expect(cadastro.uri).toContain('otpauth://totp/');
      expect(cadastro.qrCode.startsWith('data:image/png;base64,')).toBe(true);
      expect(usuario.update).toHaveBeenCalledWith({
        where: { id: 'u1' },
        data: { totpSegredo: `cifrado(${cadastro.segredo})` },
      });
    });

    it('recusa cadastrar por cima de um 2FA ativo', async () => {
      usuario.findUniqueOrThrow.mockResolvedValue(
        usuarioFake({ totpAtivadoEm: new Date() }),
      );

      await expect(criar().iniciarCadastro('u1')).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('ativacao', () => {
    const segredo = gerarSegredoTotp();

    it('so ativa depois de conferir um codigo do app', async () => {
      usuario.findUniqueOrThrow.mockResolvedValue(
        usuarioFake({ totpSegredo: `cifrado(${segredo})` }),
      );

      const codigos = await criar().ativar('u1', codigoTotp(segredo));

      expect(codigos).toHaveLength(10);
      expect(usuario.update).toHaveBeenCalledWith({
        where: { id: 'u1' },
        data: { totpAtivadoEm: expect.any(Date) },
      });
    });

    it('codigo errado nao ativa nada', async () => {
      usuario.findUniqueOrThrow.mockResolvedValue(
        usuarioFake({ totpSegredo: `cifrado(${segredo})` }),
      );

      await expect(criar().ativar('u1', '000000')).rejects.toThrow(
        UnauthorizedException,
      );
      expect(usuario.update).not.toHaveBeenCalled();
    });

    it('sem segredo em cadastro, manda comecar pelo QR', async () => {
      usuario.findUniqueOrThrow.mockResolvedValue(usuarioFake());

      await expect(criar().ativar('u1', '123456')).rejects.toThrow(
        /QR code/,
      );
    });
  });

  describe('desativacao', () => {
    it('exige a senha', async () => {
      usuario.findUniqueOrThrow.mockResolvedValue(
        usuarioFake({
          senhaHash: await gerarHashSenha(SENHA),
          totpAtivadoEm: new Date(),
        }),
      );

      await expect(criar().desativar('u1', 'senha-errada')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('limpa segredo e codigos quando a senha confere', async () => {
      usuario.findUniqueOrThrow.mockResolvedValue(
        usuarioFake({
          senhaHash: await gerarHashSenha(SENHA),
          totpAtivadoEm: new Date(),
        }),
      );

      await criar().desativar('u1', SENHA);

      expect(codigoRecuperacao.deleteMany).toHaveBeenCalledWith({
        where: { usuarioId: 'u1' },
      });
      expect(usuario.update).toHaveBeenCalledWith({
        where: { id: 'u1' },
        data: { totpSegredo: null, totpAtivadoEm: null },
      });
    });
  });

  describe('conferencia no login', () => {
    const segredo = gerarSegredoTotp();

    beforeEach(() => {
      usuario.findUniqueOrThrow.mockResolvedValue(
        usuarioFake({
          totpSegredo: `cifrado(${segredo})`,
          totpAtivadoEm: new Date(),
        }),
      );
    });

    it('aceita o codigo do app', async () => {
      await expect(criar().conferir('u1', codigoTotp(segredo))).resolves.toBe(
        true,
      );
    });

    it('aceita codigo de recuperacao e o consome', async () => {
      codigoRecuperacao.updateMany.mockResolvedValue({ count: 1 });

      await expect(criar().conferir('u1', 'abcd-2345')).resolves.toBe(true);
      expect(codigoRecuperacao.updateMany).toHaveBeenCalledWith({
        // `usadoEm: null` no filtro e o que torna o consumo atomico.
        where: {
          usuarioId: 'u1',
          codigoHash: hashDoCodigo('ABCD2345'),
          usadoEm: null,
        },
        data: { usadoEm: expect.any(Date) },
      });
    });

    it('recusa codigo de recuperacao ja usado', async () => {
      codigoRecuperacao.updateMany.mockResolvedValue({ count: 0 });

      await expect(criar().conferir('u1', 'abcd-2345')).resolves.toBe(false);
    });

    it('usuario sem 2FA ativo nunca confere', async () => {
      usuario.findUniqueOrThrow.mockResolvedValue(usuarioFake());

      await expect(criar().conferir('u1', codigoTotp(segredo))).resolves.toBe(
        false,
      );
    });
  });
});
