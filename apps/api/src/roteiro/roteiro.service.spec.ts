import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PapelUsuario, Prisma } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { ROTEIRO_PADRAO, RoteiroDoBot, roteiroPadrao } from './roteiro';
import { RoteiroService } from './roteiro.service';

const CLINICA = 'clinica-1';

const autor: UsuarioAutenticado = {
  id: 'usuario-1',
  clinicaId: CLINICA,
  papel: PapelUsuario.SUPERVISOR,
  email: 'sup@clinica.local',
};

function comSaudacao(saudacao: string): RoteiroDoBot {
  return {
    ...ROTEIRO_PADRAO,
    textos: { ...ROTEIRO_PADRAO.textos, saudacao },
  };
}

describe('RoteiroService (Lote 3)', () => {
  const roteiroVersao = {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    create: jest.fn(),
  };
  const usuario = { findMany: jest.fn() };
  const escopado = { roteiroVersao, usuario };
  const prisma = {
    paraClinica: jest.fn(() => escopado),
    clinica: { findUniqueOrThrow: jest.fn(), findUnique: jest.fn() },
  };

  let service: RoteiroService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.paraClinica.mockReturnValue(escopado);
    prisma.clinica.findUniqueOrThrow.mockResolvedValue({
      nome: 'Clínica Sorriso',
      modeloDoRoteiro: 'GERAL',
    });
    prisma.clinica.findUnique.mockResolvedValue({ modeloDoRoteiro: 'GERAL' });
    roteiroVersao.findFirst.mockResolvedValue(null);
    roteiroVersao.create.mockResolvedValue({});
    usuario.findMany.mockResolvedValue([]);
    service = new RoteiroService(prisma as unknown as PrismaService);
  });

  describe('doBot', () => {
    it('sem versao gravada, o bot usa o padrao', async () => {
      await expect(service.doBot(CLINICA)).resolves.toEqual(ROTEIRO_PADRAO);
      expect(prisma.paraClinica).toHaveBeenCalledWith(CLINICA);
    });

    it('empresa de antes do Lote 7 recebe o padrao de clinica odontologica', async () => {
      prisma.clinica.findUnique.mockResolvedValue({
        modeloDoRoteiro: 'ODONTOLOGIA',
      });

      await expect(service.doBot(CLINICA)).resolves.toEqual(
        roteiroPadrao('ODONTOLOGIA'),
      );
      expect(prisma.clinica.findUnique).toHaveBeenCalledWith({
        where: { id: CLINICA },
        select: { modeloDoRoteiro: true },
      });
    });

    it('versao gravada sem algum texto completa com o padrao do modelo', async () => {
      prisma.clinica.findUnique.mockResolvedValue({
        modeloDoRoteiro: 'ODONTOLOGIA',
      });
      roteiroVersao.findFirst.mockResolvedValue({
        conteudo: { textos: { saudacao: 'Oi da {empresa}' } },
      });

      const roteiro = await service.doBot(CLINICA);

      expect(roteiro.textos.saudacao).toBe('Oi da {empresa}');
      expect(roteiro.servicos).toEqual(roteiroPadrao('ODONTOLOGIA').servicos);
    });

    it('com versao, usa a de maior numero', async () => {
      roteiroVersao.findFirst.mockResolvedValue({
        conteudo: comSaudacao('Oi da {empresa}'),
      });

      const roteiro = await service.doBot(CLINICA);

      expect(roteiro.textos.saudacao).toBe('Oi da {empresa}');
      expect(roteiroVersao.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ orderBy: { numero: 'desc' } }),
      );
    });
  });

  it('"Voltar tudo ao padrao" leva ao padrao do modelo da empresa (Lote 7)', async () => {
    prisma.clinica.findUniqueOrThrow.mockResolvedValue({
      nome: 'Clínica Sorriso',
      modeloDoRoteiro: 'ODONTOLOGIA',
    });

    const publico = await service.atual(autor);

    expect(publico.padrao).toEqual(roteiroPadrao('ODONTOLOGIA'));
    expect(publico.roteiro).toEqual(roteiroPadrao('ODONTOLOGIA'));
  });

  it('atual traz o que o editor precisa, inclusive o consentimento fixo', async () => {
    const publico = await service.atual(autor);

    expect(publico.numero).toBeNull();
    expect(publico.roteiro).toEqual(ROTEIRO_PADRAO);
    expect(publico.definicoes.map((d) => d.chave)).toContain('saudacao');
    expect(publico.definicoes.map((d) => d.chave)).not.toContain(
      'consentimento',
    );
    expect(publico.fixos.consentimento).toContain('Clínica Sorriso');
    expect(publico.fixos.botoesConsentimento).toEqual(['Aceito', 'Não aceito']);
  });

  describe('salvar', () => {
    it('grava a versao 1 sobre o padrao, com o autor', async () => {
      await service.salvar(autor, comSaudacao('Oi da {empresa}'), null);

      expect(roteiroVersao.create).toHaveBeenCalledWith({
        data: {
          clinicaId: CLINICA,
          numero: 1,
          conteudo: comSaudacao('Oi da {empresa}'),
          autorId: 'usuario-1',
          restauradaDe: null,
        },
      });
    });

    it('a seguinte e a versao em uso mais um', async () => {
      roteiroVersao.findFirst.mockResolvedValue({
        numero: 4,
        conteudo: comSaudacao('Antes'),
      });

      await service.salvar(autor, comSaudacao('Depois'), 4);

      expect(roteiroVersao.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ numero: 5 }),
      });
    });

    it('recusa com a lista de problemas, sem gravar', async () => {
      const erro = await service
        .salvar(autor, { textos: { perguntaNome: 'Oi {nome}' } }, null)
        .catch((e: unknown) => e);

      expect(erro).toBeInstanceOf(BadRequestException);
      expect((erro as BadRequestException).getResponse()).toEqual({
        message: '{nome} não existe neste texto, que não usa variáveis',
        problemas: [
          {
            campo: 'textos.perguntaNome',
            mensagem: '{nome} não existe neste texto, que não usa variáveis',
          },
        ],
      });
      expect(roteiroVersao.create).not.toHaveBeenCalled();
    });

    it('quem editou uma versao antiga recebe 409, e nada e gravado', async () => {
      roteiroVersao.findFirst.mockResolvedValue({
        numero: 3,
        conteudo: ROTEIRO_PADRAO,
      });

      await expect(
        service.salvar(autor, comSaudacao('Minha versão'), 2),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(roteiroVersao.create).not.toHaveBeenCalled();
    });

    it('quem abriu o padrao mas alguem ja gravou tambem recebe 409', async () => {
      roteiroVersao.findFirst.mockResolvedValue({
        numero: 1,
        conteudo: ROTEIRO_PADRAO,
      });

      await expect(
        service.salvar(autor, comSaudacao('x'), null),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('duas gravacoes no mesmo instante: a unique decide e a segunda recebe 409', async () => {
      roteiroVersao.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('unique', {
          code: 'P2002',
          clientVersion: '6',
        }),
      );

      await expect(
        service.salvar(autor, comSaudacao('x'), null),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('salvar sem mudar nada nao cria versao', async () => {
      roteiroVersao.findFirst.mockResolvedValue({
        numero: 2,
        conteudo: comSaudacao('Igual'),
      });

      await service.salvar(autor, comSaudacao('Igual'), 2);

      expect(roteiroVersao.create).not.toHaveBeenCalled();
    });
  });

  describe('restaurar', () => {
    it('grava uma versao nova copiada da antiga, sem reescrever o historico', async () => {
      roteiroVersao.findUnique.mockResolvedValue({
        numero: 1,
        conteudo: comSaudacao('Primeira'),
      });
      roteiroVersao.findFirst.mockResolvedValue({
        numero: 3,
        conteudo: comSaudacao('Terceira'),
      });

      await service.restaurar(autor, 1, 3);

      expect(roteiroVersao.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          numero: 4,
          conteudo: comSaudacao('Primeira'),
          restauradaDe: 1,
        }),
      });
    });

    it('versao inexistente e 404', async () => {
      roteiroVersao.findUnique.mockResolvedValue(null);

      await expect(service.restaurar(autor, 9, 3)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  it('historico diz o que mudou em cada versao e quem gravou', async () => {
    roteiroVersao.findMany.mockResolvedValue([
      {
        numero: 2,
        conteudo: { ...comSaudacao('Oi'), rotuloLista: 'Escolher' },
        criadoEm: new Date('2026-12-09T12:00:00Z'),
        autorId: 'usuario-2',
        restauradaDe: null,
      },
      {
        numero: 1,
        conteudo: comSaudacao('Oi'),
        criadoEm: new Date('2026-12-08T12:00:00Z'),
        autorId: 'usuario-que-saiu',
        restauradaDe: null,
      },
    ]);
    usuario.findMany.mockResolvedValue([{ id: 'usuario-2', nome: 'Bia' }]);

    const historico = await service.historico(autor);

    expect(historico).toEqual([
      expect.objectContaining({
        numero: 2,
        autor: 'Bia',
        mudancas: ['Botão da lista'],
      }),
      expect.objectContaining({
        numero: 1,
        autor: null,
        mudancas: ['Saudação'],
      }),
    ]);
  });
});
