import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ModeloDoRoteiro, PapelUsuario } from '@prisma/client';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { UsuarioAutenticado } from '../auth/auth.types';
import { conferirSenha } from '../auth/senha';
import { PrismaService } from '../prisma/prisma.service';
import { TAGS_PADRAO, TEMPLATES_PADRAO } from './padroes-da-empresa';
import { PlataformaService } from './plataforma.service';

const OPERADOR: UsuarioAutenticado = {
  id: 'op-1',
  clinicaId: 'casa-do-operador',
  papel: PapelUsuario.ADMIN,
  email: 'dona@plataforma.local',
};

function linha(extra: Record<string, unknown> = {}) {
  return {
    id: 'empresa-nova',
    nome: 'Padaria São João',
    slug: 'padaria-sao-joao',
    ativa: true,
    modeloDoRoteiro: ModeloDoRoteiro.GERAL,
    criadoEm: new Date('2026-12-09T12:00:00Z'),
    metaPhoneNumberId: null,
    metaWabaId: null,
    metaAccessToken: null,
    tetoCustoMetaMes: null,
    ladoALadoDesde: null,
    _count: { usuarios: 1 },
    ...extra,
  };
}

describe('PlataformaService (Lote 8)', () => {
  const tx = {
    clinica: {
      create: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
    },
    refreshToken: { updateMany: jest.fn() },
    usuario: { create: jest.fn() },
    campanha: { upsert: jest.fn() },
    tag: { upsert: jest.fn() },
    templateMensagem: { upsert: jest.fn() },
  };
  const prisma = {
    clinica: { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    usuario: { findUnique: jest.fn() },
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const auditoria = { registrar: jest.fn() };
  const service = new PlataformaService(
    prisma as unknown as PrismaService,
    auditoria as unknown as AuditoriaService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.clinica.findUnique.mockResolvedValue(null);
    prisma.usuario.findUnique.mockResolvedValue(null);
    tx.clinica.create.mockResolvedValue({ id: 'empresa-nova' });
    tx.clinica.findUniqueOrThrow.mockResolvedValue(linha());
  });

  it('lista as empresas sem nunca devolver o token', async () => {
    prisma.clinica.findMany.mockResolvedValue([
      linha({
        metaPhoneNumberId: '1098',
        metaWabaId: '2001',
        metaAccessToken: 'enc:v1:abc',
        _count: { usuarios: 3 },
      }),
    ]);

    const [empresa] = await service.listar();

    expect(empresa.whatsapp).toEqual({
      phoneNumberId: '1098',
      wabaId: '2001',
      tokenProprio: true,
    });
    expect(empresa.usuariosAtivos).toBe(3);
    expect(JSON.stringify(empresa)).not.toContain('enc:v1');
  });

  it('cria a empresa com os padroes e o primeiro admin com senha provisoria', async () => {
    const criada = await service.criar(OPERADOR, {
      nome: '  Padaria São João ',
      adminNome: 'Joana',
      adminEmail: ' Joana@Padaria.COM ',
    });

    expect(tx.clinica.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          nome: 'Padaria São João',
          slug: 'padaria-sao-joao',
          modeloDoRoteiro: ModeloDoRoteiro.GERAL,
          horarioAtendimento: expect.any(Object),
        }),
      }),
    );

    // Os mesmos padroes do seed: campanha organica, tags e templates.
    expect(tx.campanha.upsert).toHaveBeenCalledTimes(1);
    expect(tx.tag.upsert).toHaveBeenCalledTimes(TAGS_PADRAO.length);
    expect(tx.templateMensagem.upsert).toHaveBeenCalledTimes(
      TEMPLATES_PADRAO.length,
    );

    const { data } = tx.usuario.create.mock.calls[0][0];
    expect(data).toMatchObject({
      clinicaId: 'empresa-nova',
      nome: 'Joana',
      email: 'joana@padaria.com',
      papel: PapelUsuario.ADMIN,
      deveTrocarSenha: true,
    });
    expect(criada.admin.email).toBe('joana@padaria.com');
    expect(criada.admin.senhaProvisoria.length).toBeGreaterThanOrEqual(12);
    await expect(
      conferirSenha(criada.admin.senhaProvisoria, data.senhaHash),
    ).resolves.toBe(true);

    // Entra na trilha da empresa nova, com o operador como autor.
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        clinicaId: 'empresa-nova',
        usuarioEmail: 'dona@plataforma.local',
        acao: 'Empresa criada pela plataforma',
      }),
    );
  });

  it('respeita o endereco e o modelo de roteiro escolhidos', async () => {
    await service.criar(OPERADOR, {
      nome: 'Clínica Sorriso',
      slug: 'sorriso-centro',
      modeloDoRoteiro: ModeloDoRoteiro.ODONTOLOGIA,
      adminNome: 'Rui',
      adminEmail: 'rui@sorriso.com',
    });

    expect(tx.clinica.create.mock.calls[0][0].data).toMatchObject({
      slug: 'sorriso-centro',
      modeloDoRoteiro: ModeloDoRoteiro.ODONTOLOGIA,
    });
  });

  it('endereco ja usado ou e-mail ja usado: conflito, sem gravar nada', async () => {
    prisma.clinica.findUnique.mockResolvedValueOnce({ id: 'outra' });

    await expect(
      service.criar(OPERADOR, {
        nome: 'Padaria São João',
        adminNome: 'Joana',
        adminEmail: 'joana@padaria.com',
      }),
    ).rejects.toThrow(/padaria-sao-joao/);

    prisma.usuario.findUnique.mockResolvedValueOnce({ id: 'alguem' });

    await expect(
      service.criar(OPERADOR, {
        nome: 'Outra Padaria',
        adminNome: 'Joana',
        adminEmail: 'joana@padaria.com',
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('nome sem letra nem numero nao vira endereco', async () => {
    await expect(
      service.criar(OPERADOR, {
        nome: '!!!',
        adminNome: 'Joana',
        adminEmail: 'joana@padaria.com',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('ativar e desativar', () => {
    const situacao = (ativa: boolean) => {
      prisma.clinica.findUnique.mockImplementation(({ select }) =>
        select._count ? linha({ ativa: !ativa }) : { ativa, nome: 'Padaria' },
      );
    };

    it('desativa, revoga as sessoes da empresa e registra na trilha dela', async () => {
      situacao(true);
      tx.refreshToken.updateMany.mockResolvedValue({ count: 3 });

      await service.alterarSituacao(OPERADOR, 'empresa-nova', false);

      expect(tx.clinica.update).toHaveBeenCalledWith({
        where: { id: 'empresa-nova' },
        data: { ativa: false },
      });
      expect(tx.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { usuario: { clinicaId: 'empresa-nova' }, revogadoEm: null },
        data: { revogadoEm: expect.any(Date) },
      });
      expect(auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({
          clinicaId: 'empresa-nova',
          acao: 'Empresa desativada pela plataforma',
          detalhes: { sessoesRevogadas: 3 },
        }),
      );
    });

    it('reativar nao mexe nas sessoes', async () => {
      situacao(false);

      await service.alterarSituacao(OPERADOR, 'empresa-nova', true);

      expect(tx.clinica.update).toHaveBeenCalledWith({
        where: { id: 'empresa-nova' },
        data: { ativa: true },
      });
      expect(tx.refreshToken.updateMany).not.toHaveBeenCalled();
      expect(auditoria.registrar.mock.calls[0][0].acao).toBe(
        'Empresa reativada pela plataforma',
      );
    });

    it('o operador nao desativa a empresa da propria conta', async () => {
      situacao(true);

      await expect(
        service.alterarSituacao(OPERADOR, 'casa-do-operador', false),
      ).rejects.toThrow(/sua própria conta/);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('sem mudanca ou empresa que nao existe: recusa sem gravar', async () => {
      situacao(true);
      await expect(
        service.alterarSituacao(OPERADOR, 'empresa-nova', true),
      ).rejects.toThrow('A empresa já está ativa');

      prisma.clinica.findUnique.mockResolvedValue(null);
      await expect(
        service.alterarSituacao(OPERADOR, 'sumiu', false),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('teto do custo da Meta (Lote 9)', () => {
    beforeEach(() => {
      prisma.clinica.findUnique.mockImplementation(({ select }) =>
        select._count
          ? linha({ tetoCustoMetaMes: { toString: () => '300.00' } })
          : { tetoCustoMetaMes: null },
      );
    });

    it('grava o teto da empresa e registra antes e depois na trilha dela', async () => {
      const empresa = await service.definirTeto(OPERADOR, 'empresa-nova', 300);

      expect(prisma.clinica.update).toHaveBeenCalledWith({
        where: { id: 'empresa-nova' },
        data: { tetoCustoMetaMes: 300 },
      });
      expect(auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({
          clinicaId: 'empresa-nova',
          usuarioId: 'op-1',
          acao: 'Teto do custo da Meta alterado pela plataforma',
          detalhes: { antes: null, depois: 300 },
        }),
      );
      expect(empresa.tetoCustoMetaMes).toBe(300);
    });

    it('null volta ao padrao da plataforma', async () => {
      prisma.clinica.findUnique.mockImplementation(({ select }) =>
        select._count ? linha() : { tetoCustoMetaMes: { toString: () => '80.00' } },
      );

      const empresa = await service.definirTeto(OPERADOR, 'empresa-nova', null);

      expect(prisma.clinica.update.mock.calls[0][0].data).toEqual({
        tetoCustoMetaMes: null,
      });
      expect(auditoria.registrar.mock.calls[0][0].detalhes).toEqual({
        antes: 80,
        depois: null,
      });
      expect(empresa.tetoCustoMetaMes).toBeNull();
    });

    it('recusa empresa desconhecida e teto igual ao atual', async () => {
      prisma.clinica.findUnique.mockResolvedValue(null);
      await expect(
        service.definirTeto(OPERADOR, 'sumiu', 10),
      ).rejects.toBeInstanceOf(NotFoundException);

      prisma.clinica.findUnique.mockResolvedValue({
        tetoCustoMetaMes: { toString: () => '10.00' },
      });
      await expect(
        service.definirTeto(OPERADOR, 'empresa-nova', 10),
      ).rejects.toThrow('Nada para alterar');

      expect(prisma.clinica.update).not.toHaveBeenCalled();
      expect(auditoria.registrar).not.toHaveBeenCalled();
    });
  });
  describe('lado a lado com a plataforma anterior (Lote 10)', () => {
    const DESDE = new Date('2026-12-01T12:00:00Z');

    it('liga, marcando desde quando, e registra na trilha da empresa', async () => {
      prisma.clinica.findUnique.mockImplementation(({ select }) =>
        select._count ? linha({ ladoALadoDesde: DESDE }) : { ladoALadoDesde: null },
      );

      const empresa = await service.definirLadoALado(OPERADOR, 'empresa-nova', true);

      expect(prisma.clinica.update).toHaveBeenCalledWith({
        where: { id: 'empresa-nova' },
        data: { ladoALadoDesde: expect.any(Date) },
      });
      expect(auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({
          clinicaId: 'empresa-nova',
          acao: 'Lado a lado com a plataforma anterior ligado pela plataforma',
        }),
      );
      expect(empresa.ladoALadoDesde).toEqual(DESDE);
    });

    it('desliga: o bot volta a atender', async () => {
      prisma.clinica.findUnique.mockImplementation(({ select }) =>
        select._count ? linha() : { ladoALadoDesde: DESDE },
      );

      await service.definirLadoALado(OPERADOR, 'empresa-nova', false);

      expect(prisma.clinica.update.mock.calls[0][0].data).toEqual({
        ladoALadoDesde: null,
      });
      expect(auditoria.registrar.mock.calls[0][0].detalhes).toEqual({
        ligado: false,
        desde: DESDE,
      });
    });

    it('recusa empresa desconhecida e o que ja esta como pedido', async () => {
      prisma.clinica.findUnique.mockResolvedValue(null);
      await expect(
        service.definirLadoALado(OPERADOR, 'sumiu', true),
      ).rejects.toBeInstanceOf(NotFoundException);

      prisma.clinica.findUnique.mockResolvedValue({ ladoALadoDesde: DESDE });
      await expect(
        service.definirLadoALado(OPERADOR, 'empresa-nova', true),
      ).rejects.toThrow('Nada para alterar');

      expect(prisma.clinica.update).not.toHaveBeenCalled();
    });
  });
});
