import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  CategoriaTemplate,
  Prisma,
  StatusAprovacaoMeta,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TemplatesService } from './templates.service';

const CLINICA = 'clinica-1';

function templateFake(sobrescreve: Record<string, unknown> = {}) {
  return {
    id: 'template-1',
    nome: 'lembrete_consulta',
    metaTemplateName: null,
    categoria: CategoriaTemplate.UTILITY,
    status: StatusAprovacaoMeta.PENDENTE,
    idioma: 'pt_BR',
    texto: 'Olá, {{1}}! Consulta amanhã, {{2}}, na {{3}}.',
    atualizadoEm: new Date('2026-08-20T12:00:00.000Z'),
    ...sobrescreve,
  };
}

describe('TemplatesService (ETP2/ETP14)', () => {
  const templateMensagem = {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  };
  const prisma = { paraClinica: jest.fn(() => ({ templateMensagem })) };

  const criar = () =>
    new TemplatesService(prisma as unknown as PrismaService);

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.paraClinica.mockReturnValue({ templateMensagem });
    templateMensagem.findMany.mockResolvedValue([templateFake()]);
    templateMensagem.findUnique.mockResolvedValue(templateFake());
    templateMensagem.create.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) =>
        templateFake(data),
    );
    templateMensagem.update.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) =>
        templateFake(data),
    );
    templateMensagem.delete.mockResolvedValue({});
  });

  describe('listagem', () => {
    it('deriva a quantidade de parametros do texto', async () => {
      const [template] = await criar().listar(CLINICA);

      expect(template.parametros).toBe(3);
    });

    it('marca o que uma automacao da ETP14 usa', async () => {
      const [template] = await criar().listar(CLINICA);

      expect(template.usadoPorAutomacao).toBe(true);
    });

    it('template livre nao aparece como de automacao', async () => {
      templateMensagem.findMany.mockResolvedValue([
        templateFake({ nome: 'reativacao', texto: 'Oi {{1}}!' }),
      ]);

      const [template] = await criar().listar(CLINICA);

      expect(template.usadoPorAutomacao).toBe(false);
      expect(template.parametros).toBe(1);
    });
  });

  describe('criacao', () => {
    it('cria com nome limpo e sem meta name vazio', async () => {
      await criar().criar(CLINICA, {
        nome: '  reativacao  ',
        texto: 'Oi {{1}}, faz tempo!',
        categoria: CategoriaTemplate.MARKETING,
        metaTemplateName: '   ',
      });

      expect(templateMensagem.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          nome: 'reativacao',
          metaTemplateName: null,
        }),
      });
    });

    it('nome repetido vira 409, nao erro cru do Prisma', async () => {
      templateMensagem.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('unique', {
          code: 'P2002',
          clientVersion: '6.19.0',
        }),
      );

      await expect(
        criar().criar(CLINICA, {
          nome: 'reativacao',
          texto: 'Oi {{1}}!',
          categoria: CategoriaTemplate.MARKETING,
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('validacao do texto', () => {
    it('recusa numeracao com furo, que a Meta rejeitaria no cadastro', async () => {
      await expect(
        criar().criar(CLINICA, {
          nome: 'reativacao',
          texto: 'Oi {{1}}, dia {{3}}',
          categoria: CategoriaTemplate.MARKETING,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('recusa texto que nao bate com o que a automacao manda', async () => {
      // `lembrete_consulta` manda 3 valores; texto com 2 quebraria o envio na
      // vespera da consulta de alguem, sem ninguem ser avisado a tempo.
      await expect(
        criar().atualizar(CLINICA, 'template-1', {
          texto: 'Olá, {{1}}! Consulta amanhã, {{2}}.',
        }),
      ).rejects.toThrow(/manda 3 valor\(es\), mas o texto tem 2/);
      expect(templateMensagem.update).not.toHaveBeenCalled();
    });

    it('aceita texto com a quantidade certa', async () => {
      await criar().atualizar(CLINICA, 'template-1', {
        texto: 'Oi {{1}}, dia {{2}}, na {{3}}.',
      });

      expect(templateMensagem.update).toHaveBeenCalled();
    });

    it('template livre pode ter qualquer quantidade', async () => {
      templateMensagem.findUnique.mockResolvedValue(
        templateFake({ nome: 'reativacao' }),
      );

      await criar().atualizar(CLINICA, 'template-1', { texto: 'Oi {{1}}!' });

      expect(templateMensagem.update).toHaveBeenCalled();
    });
  });

  describe('aprovacao', () => {
    it('marca aprovado, que e o que destrava as automacoes da ETP14', async () => {
      await criar().atualizar(CLINICA, 'template-1', {
        status: StatusAprovacaoMeta.APROVADO,
        metaTemplateName: 'lembrete_consulta_v2',
      });

      expect(templateMensagem.update).toHaveBeenCalledWith({
        where: { id: 'template-1' },
        data: {
          metaTemplateName: 'lembrete_consulta_v2',
          status: StatusAprovacaoMeta.APROVADO,
        },
      });
    });

    it('template inexistente devolve 404', async () => {
      templateMensagem.findUnique.mockResolvedValue(null);

      await expect(
        criar().atualizar(CLINICA, 'sumiu', {
          status: StatusAprovacaoMeta.APROVADO,
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('remocao', () => {
    it('protege o template usado por automacao', async () => {
      await expect(criar().remover(CLINICA, 'template-1')).rejects.toThrow(
        /usado por uma automacao/,
      );
      expect(templateMensagem.delete).not.toHaveBeenCalled();
    });

    it('remove template livre', async () => {
      templateMensagem.findUnique.mockResolvedValue(
        templateFake({ nome: 'reativacao' }),
      );

      await criar().remover(CLINICA, 'template-1');

      expect(templateMensagem.delete).toHaveBeenCalledWith({
        where: { id: 'template-1' },
      });
    });
  });
});
