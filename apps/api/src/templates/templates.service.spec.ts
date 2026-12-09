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
import type { EventoTemplate } from '../whatsapp/payload';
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
    metaMotivo: null,
    metaAtualizadoEm: null,
    atualizadoEm: new Date('2026-08-20T12:00:00.000Z'),
    ...sobrescreve,
  };
}

function notificacao(campos: Partial<EventoTemplate>): EventoTemplate {
  return {
    tipo: 'TEMPLATE',
    campo: 'message_template_status_update',
    chaveDedup: 'tpl:x',
    payload: {},
    nomeTemplate: 'lembrete_consulta',
    idioma: 'pt_BR',
    eventoMeta: 'APPROVED',
    ocorridoEm: Date.parse('2026-12-08T15:00:00.000Z'),
    ...campos,
  };
}

describe('TemplatesService (ETP2/ETP14)', () => {
  const templateMensagem = {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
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

    it('utilidade com cara de oferta vem com aviso (Lote 4)', async () => {
      templateMensagem.findMany.mockResolvedValue([
        templateFake(),
        templateFake({
          id: 'template-2',
          nome: 'clareamento',
          texto: 'Olá, {{1}}! Clareamento com desconto só hoje.',
        }),
      ]);

      const [lembrete, oferta] = await criar().listar(CLINICA);

      expect(lembrete.avisoDeCategoria).toBeNull();
      expect(oferta.avisoDeCategoria).toContain('"desconto"');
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
          // Mudanca manual de status limpa o motivo que a Meta tinha dado.
          metaMotivo: null,
        },
      });
    });

    it('salvar o mesmo status nao apaga o motivo da Meta', async () => {
      await criar().atualizar(CLINICA, 'template-1', {
        status: StatusAprovacaoMeta.PENDENTE,
      });

      expect(templateMensagem.update.mock.calls[0][0].data).not.toHaveProperty(
        'metaMotivo',
      );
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

  describe('notificacao da Meta pelo webhook (Lote 1)', () => {
    beforeEach(() => {
      templateMensagem.updateMany.mockResolvedValue({ count: 1 });
    });

    it('aprova pelo nome na Meta ou, sem ele, pelo nome interno', async () => {
      const resultado = await criar().aplicarEventoDaMeta(
        CLINICA,
        notificacao({}),
      );

      expect(prisma.paraClinica).toHaveBeenCalledWith(CLINICA);
      expect(templateMensagem.updateMany).toHaveBeenCalledWith({
        where: {
          AND: [
            {
              OR: [
                { metaTemplateName: 'lembrete_consulta' },
                { metaTemplateName: null, nome: 'lembrete_consulta' },
              ],
            },
            { idioma: 'pt_BR' },
            {
              OR: [
                { metaAtualizadoEm: null },
                {
                  metaAtualizadoEm: {
                    lte: new Date('2026-12-08T15:00:00.000Z'),
                  },
                },
              ],
            },
          ],
        },
        data: {
          status: StatusAprovacaoMeta.APROVADO,
          metaMotivo: null,
          metaAtualizadoEm: new Date('2026-12-08T15:00:00.000Z'),
        },
      });
      expect(resultado).toMatchObject({ atualizados: 1 });
    });

    it('reclassificacao muda a categoria e guarda o motivo', async () => {
      await criar().aplicarEventoDaMeta(
        CLINICA,
        notificacao({
          campo: 'template_category_update',
          eventoMeta: undefined,
          categoriaAnterior: 'UTILITY',
          categoriaNova: 'MARKETING',
        }),
      );

      expect(templateMensagem.updateMany.mock.calls[0][0].data).toEqual({
        categoria: CategoriaTemplate.MARKETING,
        metaMotivo: 'Categoria alterada pela Meta: UTILITY -> MARKETING',
        metaAtualizadoEm: expect.any(Date),
      });
    });

    it('sem idioma na notificacao, nao filtra por idioma', async () => {
      await criar().aplicarEventoDaMeta(
        CLINICA,
        notificacao({ idioma: undefined }),
      );

      const { where } = templateMensagem.updateMany.mock.calls[0][0];
      expect(where.AND).toHaveLength(2);
    });

    it('evento que nao muda nada nem toca o banco', async () => {
      const resultado = await criar().aplicarEventoDaMeta(
        CLINICA,
        notificacao({ eventoMeta: 'ALGO_NOVO' }),
      );

      expect(resultado).toEqual({ atualizados: 0 });
      expect(templateMensagem.updateMany).not.toHaveBeenCalled();
    });

    it('template que a clinica nao tem devolve zero, sem erro', async () => {
      templateMensagem.updateMany.mockResolvedValue({ count: 0 });

      const resultado = await criar().aplicarEventoDaMeta(
        CLINICA,
        notificacao({ eventoMeta: 'PAUSED' }),
      );

      expect(resultado.atualizados).toBe(0);
      expect(resultado.mudanca?.status).toBe(StatusAprovacaoMeta.PAUSADO);
    });

    it('a listagem leva o motivo e o horario da Meta para o painel', async () => {
      templateMensagem.findMany.mockResolvedValue([
        templateFake({
          status: StatusAprovacaoMeta.REJEITADO,
          metaMotivo: 'Rejeitado pela Meta (INCORRECT_CATEGORY)',
          metaAtualizadoEm: new Date('2026-12-08T15:00:00.000Z'),
        }),
      ]);

      const [template] = await criar().listar(CLINICA);

      expect(template).toMatchObject({
        metaMotivo: 'Rejeitado pela Meta (INCORRECT_CATEGORY)',
        metaAtualizadoEm: new Date('2026-12-08T15:00:00.000Z'),
      });
    });
  });
});
