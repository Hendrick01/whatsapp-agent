import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PapelUsuario } from '@prisma/client';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { PlataformaService } from './plataforma.service';
import { WhatsappDaEmpresaService } from './whatsapp-da-empresa.service';

const OPERADOR: UsuarioAutenticado = {
  id: 'op-1',
  clinicaId: 'casa-do-operador',
  papel: PapelUsuario.ADMIN,
  email: 'dona@plataforma.local',
};

const TOKEN_DA_EMPRESA = 'EAAG-token-da-empresa-b-1234567890';

describe('WhatsappDaEmpresaService (Lote 8)', () => {
  const update = jest.fn();
  const findUniqueManutencao = jest.fn();
  const prisma = {
    clinica: { findUnique: jest.fn() },
    paraManutencao: () => ({
      clinica: { update, findUnique: findUniqueManutencao },
    }),
  };
  const auditoria = { registrar: jest.fn() };
  const plataforma = { obter: jest.fn().mockResolvedValue({ id: 'b' }) };
  const buscar = jest.fn();
  let tokenDaPlataforma = 'token-da-plataforma';
  const config = {
    getOrThrow: () => ({ accessToken: tokenDaPlataforma }),
  } as unknown as ConfigService;

  const service = new WhatsappDaEmpresaService(
    prisma as unknown as PrismaService,
    auditoria as unknown as AuditoriaService,
    plataforma as unknown as PlataformaService,
    config,
    buscar as unknown as typeof fetch,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    tokenDaPlataforma = 'token-da-plataforma';
    // Primeira busca: a empresa; segunda: quem ja tem o numero.
    prisma.clinica.findUnique.mockImplementation(({ where }) =>
      where.id ? { id: 'b', nome: 'Empresa B' } : null,
    );
  });

  describe('ligar', () => {
    it('grava numero, WABA e token pelo cliente que cifra, e registra so os nomes', async () => {
      await service.ligar(OPERADOR, 'b', {
        phoneNumberId: ' 1098765 ',
        wabaId: '2001002',
        accessToken: TOKEN_DA_EMPRESA,
      });

      expect(update).toHaveBeenCalledWith({
        where: { id: 'b' },
        data: {
          metaPhoneNumberId: '1098765',
          metaWabaId: '2001002',
          metaAccessToken: TOKEN_DA_EMPRESA,
        },
        select: { id: true },
      });

      const entrada = auditoria.registrar.mock.calls[0][0];
      expect(entrada).toMatchObject({
        clinicaId: 'b',
        usuarioEmail: 'dona@plataforma.local',
        detalhes: { campos: ['numero', 'waba', 'token'] },
      });
      expect(JSON.stringify(entrada)).not.toContain(TOKEN_DA_EMPRESA);
      expect(plataforma.obter).toHaveBeenCalledWith('b');
    });

    it('so o token, sem tocar no numero; e remover volta ao da plataforma', async () => {
      await service.ligar(OPERADOR, 'b', { accessToken: TOKEN_DA_EMPRESA });
      expect(update.mock.calls[0][0].data).toEqual({
        metaAccessToken: TOKEN_DA_EMPRESA,
      });

      await service.ligar(OPERADOR, 'b', { removerToken: true });
      expect(update.mock.calls[1][0].data).toEqual({ metaAccessToken: null });
    });

    it('null desliga o numero', async () => {
      await service.ligar(OPERADOR, 'b', { phoneNumberId: null });

      expect(update.mock.calls[0][0].data).toEqual({ metaPhoneNumberId: null });
    });

    it('numero de outra empresa: 409 com o nome dela, sem gravar', async () => {
      prisma.clinica.findUnique.mockImplementation(({ where }) =>
        where.id
          ? { id: 'b', nome: 'Empresa B' }
          : { id: 'a', nome: 'Empresa A' },
      );

      await expect(
        service.ligar(OPERADOR, 'b', { phoneNumberId: '1098765' }),
      ).rejects.toThrow(/Empresa A/);
      expect(update).not.toHaveBeenCalled();
    });

    it('recusa pedido vazio, token e remocao juntos, e empresa que nao existe', async () => {
      await expect(service.ligar(OPERADOR, 'b', {})).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(
        service.ligar(OPERADOR, 'b', {
          accessToken: TOKEN_DA_EMPRESA,
          removerToken: true,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      prisma.clinica.findUnique.mockResolvedValue(null);
      await expect(
        service.ligar(OPERADOR, 'sumiu', { wabaId: '2001002' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(update).not.toHaveBeenCalled();
    });

    it('corrida no numero unico vira 409', async () => {
      const { Prisma } = jest.requireActual('@prisma/client');
      update.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('unique', {
          code: 'P2002',
          clientVersion: '6.19.0',
        }),
      );

      await expect(
        service.ligar(OPERADOR, 'b', { phoneNumberId: '1098765' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('conferir', () => {
    const empresa = (extra: Record<string, unknown> = {}) => ({
      metaPhoneNumberId: '1098765',
      metaWabaId: '2001002',
      metaAccessToken: null,
      templates: [],
      ...extra,
    });

    it('sem numero, WABA ou token nenhum: diz o que falta, sem chamar a Meta', async () => {
      tokenDaPlataforma = '';
      findUniqueManutencao.mockResolvedValue(
        empresa({ metaPhoneNumberId: null, metaWabaId: null }),
      );

      const itens = await service.conferir('b');

      expect(itens.map((i) => i.nivel)).toEqual(['erro', 'erro', 'erro']);
      expect(buscar).not.toHaveBeenCalled();
    });

    it('confere na Graph com o token proprio da empresa', async () => {
      findUniqueManutencao.mockResolvedValue(
        empresa({ metaAccessToken: TOKEN_DA_EMPRESA }),
      );
      buscar.mockResolvedValue({
        ok: false,
        status: 401,
        text: async () =>
          JSON.stringify({ error: { message: 'Invalid OAuth', code: 190 } }),
      });

      const itens = await service.conferir('b');

      expect(itens[0]).toEqual({
        nivel: 'info',
        texto: 'Conferido com o token próprio da empresa',
      });
      expect(buscar).toHaveBeenCalled();
      const [, init] = buscar.mock.calls[0];
      expect(init.headers.Authorization).toBe(`Bearer ${TOKEN_DA_EMPRESA}`);
      // O token nunca aparece no que volta para a tela.
      expect(JSON.stringify(itens)).not.toContain(TOKEN_DA_EMPRESA);
    });

    it('sem token proprio, usa o da plataforma', async () => {
      findUniqueManutencao.mockResolvedValue(empresa());
      buscar.mockResolvedValue({
        ok: false,
        status: 401,
        text: async () => JSON.stringify({ error: { code: 190 } }),
      });

      const itens = await service.conferir('b');

      expect(itens[0].texto).toBe('Conferido com o token da plataforma');
      expect(buscar.mock.calls[0][1].headers.Authorization).toBe(
        'Bearer token-da-plataforma',
      );
    });
  });
});
