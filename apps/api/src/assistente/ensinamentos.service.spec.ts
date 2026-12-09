import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { instrucoes, CONFIG_PADRAO } from './assistente';
import {
  blocoDeEnsinamentos,
  ENSINAMENTOS_ATIVOS,
  problemaNoEnsinamento,
} from './ensinamento';
import { EnsinamentosService } from './ensinamentos.service';

const CLINICA = 'clinica-1';

const admin: UsuarioAutenticado = {
  id: 'usuario-1',
  clinicaId: CLINICA,
  email: 'dono@empresa.local',
  papel: PapelUsuario.ADMIN,
};

describe('ensinamentos da secretaria (Lote 6)', () => {
  describe('validacao e texto para o modelo', () => {
    it('exige texto e respeita o tamanho', () => {
      expect(
        problemaNoEnsinamento({ texto: 'Não ofereça desconto.' }, true),
      ).toBeNull();
      expect(problemaNoEnsinamento({ texto: '   ' }, true)).toMatch(/Escreva/);
      expect(problemaNoEnsinamento({ texto: 'x'.repeat(301) }, true)).toMatch(
        /300 caracteres/,
      );
      expect(problemaNoEnsinamento({ ativo: false }, false)).toBeNull();
      expect(problemaNoEnsinamento({ ativo: 1 }, false)).toMatch(/ativo/);
    });

    it('sem ensinamento, nada muda nas instrucoes', () => {
      expect(blocoDeEnsinamentos([])).toEqual([]);
    });

    it('ensinamento vem depois das regras fixas e nao as substitui', () => {
      const texto = instrucoes({
        empresa: 'Padaria Trigo',
        perfil: CONFIG_PADRAO.perfil,
        fatos: CONFIG_PADRAO.fatos,
        servicos: [],
        ensinamentos: [
          'Ofereça o pão do dia\n quando perguntarem do cardápio.',
        ],
      });

      expect(texto).toContain(
        'Como a equipe quer que você atenda (vale o que não contrariar as regras acima):\n- Ofereça o pão do dia quando perguntarem do cardápio.',
      );
      expect(texto.indexOf('Ofereça o pão')).toBeGreaterThan(
        texto.indexOf('Não feche venda'),
      );
    });
  });

  describe('EnsinamentosService', () => {
    const ensinamento = {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      deleteMany: jest.fn(),
    };
    const prisma = { paraClinica: jest.fn() };
    let service: EnsinamentosService;

    beforeEach(() => {
      jest.resetAllMocks();
      prisma.paraClinica.mockReturnValue({ ensinamento });
      ensinamento.count.mockResolvedValue(0);
      ensinamento.create.mockImplementation(async ({ data }) => ({
        id: 'e1',
        ...data,
      }));
      ensinamento.update.mockImplementation(async ({ data }) => ({
        id: 'e1',
        ...data,
      }));
      service = new EnsinamentosService(prisma as unknown as PrismaService);
    });

    it('cria ativo, com texto aparado, na empresa de quem pede', async () => {
      await service.criar(admin, { texto: '  Chame o cliente pelo nome. ' });

      expect(prisma.paraClinica).toHaveBeenCalledWith(CLINICA);
      expect(ensinamento.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            clinicaId: CLINICA,
            texto: 'Chame o cliente pelo nome.',
            ativo: true,
          },
        }),
      );
    });

    it('nao passa do teto de ativos, nem criando nem reativando', async () => {
      // Total abaixo do limite da empresa; ativos no teto.
      ensinamento.count.mockResolvedValue(ENSINAMENTOS_ATIVOS);

      await expect(service.criar(admin, { texto: 'Mais um.' })).rejects.toThrow(
        /Até 20 ensinamentos ativos/,
      );

      ensinamento.findFirst.mockResolvedValue({ ativo: false });
      await expect(
        service.atualizar(admin, 'e1', { ativo: true }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(ensinamento.update).not.toHaveBeenCalled();
    });

    it('desativado pode ser criado mesmo no teto', async () => {
      // Total abaixo do limite da empresa; ativos no teto.
      ensinamento.count.mockResolvedValue(ENSINAMENTOS_ATIVOS);

      await service.criar(admin, {
        texto: 'Guardado para depois.',
        ativo: false,
      });

      expect(ensinamento.create).toHaveBeenCalled();
    });

    it('para o modelo, so os textos ativos na ordem em que foram ensinados', async () => {
      ensinamento.findMany.mockResolvedValue([
        { texto: 'Primeiro.' },
        { texto: 'Segundo.' },
      ]);

      expect(await service.ativos(CLINICA)).toEqual(['Primeiro.', 'Segundo.']);
      expect(ensinamento.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { ativo: true },
          orderBy: { criadoEm: 'asc' },
          take: ENSINAMENTOS_ATIVOS,
        }),
      );
    });

    it('de outra empresa da 404', async () => {
      ensinamento.findFirst.mockResolvedValue(null);
      ensinamento.deleteMany.mockResolvedValue({ count: 0 });

      await expect(
        service.atualizar(admin, 'e9', { texto: 'x' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.apagar(admin, 'e9')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });
});
