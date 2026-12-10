import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PapelUsuario, StatusFunil } from '@prisma/client';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { PrismaService } from '../prisma/prisma.service';
import { ImportacaoService, ORIGEM_IMPORTADO } from './importacao.service';

const AGORA = new Date('2026-12-09T15:00:00Z');
const EMPRESA = 'empresa-1';

const PLANILHA = [
  'Nome;Celular;E-mail;Etiquetas;Etapa',
  'Ana Nova;(11) 99999-8888;ana@x.com;VIP;Orçamento',
  'Bia Antiga;(11) 98888-7777;bia@x.com;VIP, Retorno;',
  'Telefone ruim;123;;;',
].join('\r\n');

describe('ImportacaoService (Lote 10)', () => {
  const tx = {
    importacao: {
      create: jest.fn(),
      update: jest.fn(),
    },
    tag: { findMany: jest.fn(), createManyAndReturn: jest.fn() },
    cliente: { createManyAndReturn: jest.fn(), update: jest.fn() },
    clienteTag: { createMany: jest.fn() },
  };
  const escopado = {
    cliente: { findMany: jest.fn() },
    tag: { findMany: jest.fn() },
    $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const prisma = {
    clinica: { findUnique: jest.fn() },
    paraClinica: jest.fn(() => escopado),
  };
  const auditoria = { registrar: jest.fn() };
  const config = {
    getOrThrow: () => ({
      retencaoLeadMeses: 24,
      retencaoPacienteMeses: 60,
      retencaoRecusaDias: 30,
    }),
  } as unknown as ConfigService;
  const service = new ImportacaoService(
    prisma as unknown as PrismaService,
    auditoria as unknown as AuditoriaService,
    config,
  );
  const operador = {
    id: 'operador-1',
    email: 'operador@plataforma.test',
    papel: PapelUsuario.ADMIN,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.clinica.findUnique.mockResolvedValue({
      id: EMPRESA,
      fusoHorario: 'America/Sao_Paulo',
    });
    // A Bia ja e cliente, com o nome que a equipe digitou e a etiqueta VIP.
    escopado.cliente.findMany.mockResolvedValue([
      {
        id: 'cliente-bia',
        telefone: '5511988887777',
        nome: 'Bia',
        email: null,
        cidade: null,
        observacoes: null,
        contatoAnteriorEm: null,
        tags: [{ tagId: 'tag-vip' }],
      },
    ]);
    escopado.tag.findMany.mockResolvedValue([{ id: 'tag-vip', nome: 'VIP' }]);
    tx.tag.findMany.mockResolvedValue([{ id: 'tag-vip', nome: 'VIP' }]);
    tx.importacao.create.mockResolvedValue({ id: 'importacao-1' });
    tx.tag.createManyAndReturn.mockResolvedValue([
      { id: 'tag-retorno', nome: 'Retorno' },
    ]);
    tx.cliente.createManyAndReturn.mockResolvedValue([
      { id: 'cliente-ana', telefone: '5511999998888' },
    ]);
  });

  const importar = (simular: boolean, clientes = PLANILHA) =>
    service.importar(
      EMPRESA,
      { clientes },
      { simular, origem: 'Kommo', autor: operador, agora: AGORA },
    );

  it('a simulacao conta tudo e nao grava nada', async () => {
    const resultado = await importar(true);

    expect(resultado).toMatchObject({
      importacaoId: null,
      simulada: true,
      resumo: {
        origem: 'Kommo',
        clientes: {
          linhas: 3,
          novos: 1,
          completados: 1,
          semMudanca: 0,
          foraDoPrazo: 0,
          comErro: 1,
          comAviso: 0,
        },
        etiquetasNovas: ['Retorno'],
        ocorrencias: [
          {
            planilha: 'clientes',
            tipo: 'erro',
            linha: 4,
            motivo: 'telefone "123" inválido',
          },
        ],
        totalDeOcorrencias: 1,
      },
    });
    expect(escopado.$transaction).not.toHaveBeenCalled();
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('procura quem ja existe com e sem o nono', async () => {
    await importar(true);

    const formas = escopado.cliente.findMany.mock.calls[0][0].where.telefone.in;
    expect(formas).toEqual(
      expect.arrayContaining([
        '5511999998888',
        '551199998888',
        '5511988887777',
        '551188887777',
      ]),
    );
    expect(escopado.cliente.findMany.mock.calls[0][0].where.anonimizadoEm).toBeNull();
  });

  it('grava numa transacao: cria, completa e liga as etiquetas', async () => {
    const resultado = await importar(false);

    expect(resultado.importacaoId).toBe('importacao-1');
    expect(escopado.$transaction).toHaveBeenCalledTimes(1);

    expect(tx.importacao.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        clinicaId: EMPRESA,
        origem: 'Kommo',
        autorEmail: 'operador@plataforma.test',
      }),
      select: { id: true },
    });
    expect(tx.tag.createManyAndReturn).toHaveBeenCalledWith({
      data: [{ clinicaId: EMPRESA, nome: 'Retorno' }],
      select: { id: true, nome: true },
    });
    expect(tx.cliente.createManyAndReturn).toHaveBeenCalledWith({
      data: [
        {
          telefone: '5511999998888',
          nome: 'Ana Nova',
          email: 'ana@x.com',
          statusFunil: StatusFunil.ORCAMENTO,
          criadoEm: AGORA,
          contatoAnteriorEm: null,
          clinicaId: EMPRESA,
          origem: ORIGEM_IMPORTADO,
          importacaoId: 'importacao-1',
        },
      ],
      select: { id: true, telefone: true },
    });
    // A Bia ganha o e-mail que faltava; o nome dela fica.
    expect(tx.cliente.update).toHaveBeenCalledWith({
      where: { id: 'cliente-bia' },
      data: { email: 'bia@x.com' },
    });
    expect(tx.clienteTag.createMany).toHaveBeenCalledWith({
      data: [
        { clinicaId: EMPRESA, clienteId: 'cliente-ana', tagId: 'tag-vip' },
        { clinicaId: EMPRESA, clienteId: 'cliente-bia', tagId: 'tag-retorno' },
      ],
      skipDuplicates: true,
    });
    // O que o desfazer precisa, sem nenhum valor pessoal.
    expect(tx.importacao.update).toHaveBeenCalledWith({
      where: { id: 'importacao-1' },
      data: {
        concluidaEm: expect.any(Date),
        completados: [
          { clienteId: 'cliente-bia', campos: ['email'], tagIds: ['tag-retorno'] },
        ],
        etiquetasCriadas: ['tag-retorno'],
      },
    });
  });

  it('registra na trilha de auditoria da empresa', async () => {
    await importar(false);

    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        clinicaId: EMPRESA,
        usuarioId: 'operador-1',
        acao: 'Importação de outra plataforma',
        recurso: 'importacao',
        recursoId: 'importacao-1',
        detalhes: expect.objectContaining({
          origem: 'Kommo',
          via: 'plataforma',
          novos: 1,
          completados: 1,
        }),
      }),
    );
  });

  it('nada a gravar nao abre transacao', async () => {
    const resultado = await importar(false, 'telefone\n123');

    expect(resultado).toMatchObject({ importacaoId: null, simulada: false });
    expect(escopado.$transaction).not.toHaveBeenCalled();
  });

  it('empresa que nao existe e 404', async () => {
    prisma.clinica.findUnique.mockResolvedValue(null);

    await expect(importar(true)).rejects.toThrow(NotFoundException);
  });

  it('planilha vazia ou sem origem e 400', async () => {
    await expect(importar(true, '  ')).rejects.toThrow(BadRequestException);
    await expect(
      service.importar(EMPRESA, { clientes: PLANILHA }, { simular: true, origem: ' ' }),
    ).rejects.toThrow(BadRequestException);
  });
});
