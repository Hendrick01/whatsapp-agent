import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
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
      findFirst: jest.fn(),
    },
    mensagemImportada: { createMany: jest.fn(), deleteMany: jest.fn() },
    tag: {
      findMany: jest.fn(),
      createManyAndReturn: jest.fn(),
      deleteMany: jest.fn(),
    },
    cliente: {
      createManyAndReturn: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
      count: jest.fn(),
    },
    clienteTag: { createMany: jest.fn(), deleteMany: jest.fn() },
  };
  const escopado = {
    cliente: { findMany: jest.fn(), count: jest.fn() },
    importacao: { findMany: jest.fn(), findFirst: jest.fn() },
    mensagemImportada: { findMany: jest.fn() },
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
    tx.cliente.createManyAndReturn.mockImplementation(async ({ data }) =>
      data.map((novo: { telefone: string }) => ({
        id: `cliente-${novo.telefone.slice(-4)}`,
        telefone: novo.telefone,
      })),
    );
    escopado.mensagemImportada.findMany.mockResolvedValue([]);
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
        { clinicaId: EMPRESA, clienteId: 'cliente-8888', tagId: 'tag-vip' },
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

  describe('historico de conversas', () => {
    const HISTORICO = [
      'telefone;data;de;texto',
      // A Ana vem na planilha de clientes.
      '11999998888;05/11/2026 10:00;cliente;Oi, quero um orçamento',
      '11999998888;05/11/2026 10:02;Carla;Claro! Para quando?',
      // A Bia ja existe, aqui sem o nono; a primeira mensagem ja foi importada.
      '1188887777;01/10/2026 09:00;cliente;Bom dia',
      '1188887777;01/10/2026 09:05;empresa;Bom dia, Bia',
      // So no historico: entra so com o numero.
      '21977776666;20/11/2026 18:00;cliente;Vocês abrem sábado?',
      // So no historico e antigo demais: fica de fora.
      '31966665555;10/01/2022 08:00;cliente;Olá',
      'sem-telefone;10/01/2022 08:00;cliente;Olá',
    ].join('\n');

    beforeEach(() => {
      escopado.mensagemImportada.findMany.mockResolvedValue([
        {
          clienteId: 'cliente-bia',
          enviadaEm: new Date('2026-10-01T12:00:00Z'),
          doCliente: true,
          texto: 'Bom dia',
        },
      ]);
    });

    const comHistorico = (simular: boolean) =>
      service.importar(
        EMPRESA,
        { clientes: PLANILHA, historico: HISTORICO },
        { simular, origem: 'Kommo', autor: operador, agora: AGORA },
      );

    it('conta as mensagens e os clientes que so aparecem no historico', async () => {
      const { resumo } = await comHistorico(true);

      expect(resumo.historico).toEqual({
        linhas: 7,
        importadas: 4,
        jaImportadas: 1,
        foraDoPrazo: 1,
        comErro: 1,
      });
      expect(resumo.clientes).toMatchObject({ novos: 2, soNoHistorico: 1 });
      expect(resumo.ocorrencias.filter((o) => o.planilha === 'historico')).toEqual([
        expect.objectContaining({ tipo: 'fora do prazo', linha: 7 }),
        expect.objectContaining({ tipo: 'erro', linha: 8 }),
      ]);
    });

    it('grava cada mensagem no cliente certo, o novo e o que ja existia', async () => {
      await comHistorico(false);

      const gravadas = tx.mensagemImportada.createMany.mock.calls[0][0].data;
      expect(
        gravadas.map((m: { clienteId: string; texto: string; autor: string | null }) => [
          m.clienteId,
          m.texto,
          m.autor,
        ]),
      ).toEqual([
        ['cliente-8888', 'Oi, quero um orçamento', null],
        ['cliente-8888', 'Claro! Para quando?', 'Carla'],
        ['cliente-bia', 'Bom dia, Bia', null],
        ['cliente-6666', 'Vocês abrem sábado?', null],
      ]);
      expect(gravadas[0]).toMatchObject({
        clinicaId: EMPRESA,
        importacaoId: 'importacao-1',
        doCliente: true,
        enviadaEm: new Date('2026-11-05T13:00:00Z'),
      });
    });

    it('o cliente que so tem historico nasce na primeira mensagem', async () => {
      await comHistorico(false);

      const novos = tx.cliente.createManyAndReturn.mock.calls[0][0].data;
      expect(novos[1]).toMatchObject({
        telefone: '5521977776666',
        criadoEm: new Date('2026-11-20T21:00:00Z'),
        contatoAnteriorEm: new Date('2026-11-20T21:00:00Z'),
        origem: ORIGEM_IMPORTADO,
      });
    });

    it('o resumo gravado nao leva as ocorrencias, que citam a planilha', async () => {
      await comHistorico(false);

      const gravado = tx.importacao.create.mock.calls[0][0].data.resumo;
      expect(gravado.ocorrencias).toEqual([]);
      expect(gravado.totalDeOcorrencias).toBeGreaterThan(0);
    });

    it('so o historico, sem a planilha de clientes, tambem vale', async () => {
      const { resumo } = await service.importar(
        EMPRESA,
        { historico: HISTORICO },
        { simular: true, origem: 'Kommo', agora: AGORA },
      );

      expect(resumo.clientes).toMatchObject({
        linhas: 0,
        novos: 2,
        soNoHistorico: 2,
      });
      expect(resumo.historico.importadas).toBe(4);
    });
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
  describe('lista e desfazer (Plataforma)', () => {
    const CONCLUIDA = new Date('2026-12-09T15:00:05Z');
    const importacao = (id: string, extra: Record<string, unknown> = {}) => ({
      id,
      origem: 'Kommo',
      autorEmail: operador.email,
      criadoEm: new Date('2026-12-09T15:00:00Z'),
      concluidaEm: CONCLUIDA,
      desfeitaEm: null,
      resumo: { origem: 'Kommo' },
      ...extra,
    });

    beforeEach(() => {
      escopado.importacao.findFirst.mockResolvedValue(null);
      escopado.cliente.count.mockResolvedValue(0);
      tx.importacao.findFirst.mockReset();
      tx.cliente.count.mockResolvedValue(0);
      tx.mensagemImportada.deleteMany.mockResolvedValue({ count: 12 });
      tx.cliente.deleteMany.mockResolvedValue({ count: 4 });
      tx.cliente.updateMany.mockResolvedValue({ count: 1 });
      tx.tag.deleteMany.mockResolvedValue({ count: 1 });
    });

    it('so a mais recente ainda de pe oferece desfazer', async () => {
      escopado.importacao.findMany.mockResolvedValue([
        importacao('i3', { desfeitaEm: new Date('2026-12-09T16:00:00Z') }),
        importacao('i2'),
        importacao('i1'),
      ]);

      const lista = await service.listar(EMPRESA);

      expect(lista.map((item) => [item.id, item.desfazer])).toEqual([
        ['i3', null],
        ['i2', { pode: true, motivo: null }],
        ['i1', null],
      ]);
    });

    it('quem ja conversou, agendou ou foi mexido trava o desfazer', async () => {
      escopado.importacao.findMany.mockResolvedValue([importacao('i1')]);
      escopado.cliente.count.mockResolvedValue(3);

      const [item] = await service.listar(EMPRESA);

      expect(escopado.cliente.count).toHaveBeenCalledWith({
        where: {
          importacaoId: 'i1',
          OR: [
            { conversas: { some: {} } },
            { agendamentos: { some: {} } },
            { atualizadoEm: { gt: CONCLUIDA } },
          ],
        },
      });
      expect(item.desfazer).toEqual({
        pode: false,
        motivo:
          '3 clientes desta importação já conversaram, agendaram ou foram alterados por aqui',
      });
    });

    it('desfaz: tira criados e historico, devolve so quem nao mudou depois', async () => {
      tx.importacao.findFirst
        .mockResolvedValueOnce({
          ...importacao('i1'),
          completados: [
            { clienteId: 'cliente-bia', campos: ['email'], tagIds: ['tag-retorno'] },
            { clienteId: 'cliente-carla', campos: ['cidade'], tagIds: ['tag-vip'] },
          ],
          etiquetasCriadas: ['tag-retorno'],
        })
        .mockResolvedValueOnce(null);
      tx.cliente.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 0 });

      const desfeita = await service.desfazer(EMPRESA, 'i1', operador);

      expect(desfeita).toEqual({
        clientesRemovidos: 4,
        mensagensRemovidas: 12,
        clientesRevertidos: 1,
        clientesMantidos: 1,
        etiquetasRemovidas: 1,
      });
      expect(tx.mensagemImportada.deleteMany).toHaveBeenCalledWith({
        where: { importacaoId: 'i1' },
      });
      expect(tx.cliente.deleteMany).toHaveBeenCalledWith({
        where: {
          importacaoId: 'i1',
          conversas: { none: {} },
          agendamentos: { none: {} },
        },
      });
      expect(tx.cliente.updateMany).toHaveBeenNthCalledWith(1, {
        where: {
          id: 'cliente-bia',
          atualizadoEm: { lte: CONCLUIDA },
          anonimizadoEm: null,
        },
        data: { email: null },
      });
      // A Carla mudou depois: nem o campo nem a etiqueta saem.
      expect(tx.clienteTag.deleteMany).toHaveBeenCalledTimes(1);
      expect(tx.clienteTag.deleteMany).toHaveBeenCalledWith({
        where: { clienteId: 'cliente-bia', tagId: { in: ['tag-retorno'] } },
      });
      expect(tx.tag.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: ['tag-retorno'] }, clientes: { none: {} } },
      });
      expect(tx.importacao.update).toHaveBeenCalledWith({
        where: { id: 'i1' },
        data: { desfeitaEm: expect.any(Date) },
      });
      expect(auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({
          clinicaId: EMPRESA,
          usuarioEmail: operador.email,
          acao: 'Importação desfeita',
          recursoId: 'i1',
        }),
      );
    });

    it('com importacao mais nova de pe, recusa sem apagar nada', async () => {
      tx.importacao.findFirst
        .mockResolvedValueOnce({ ...importacao('i1'), completados: [], etiquetasCriadas: [] })
        .mockResolvedValueOnce({ id: 'i2' });

      await expect(service.desfazer(EMPRESA, 'i1', operador)).rejects.toThrow(
        new ConflictException('Desfaça antes a importação mais recente'),
      );
      expect(tx.cliente.deleteMany).not.toHaveBeenCalled();
      expect(tx.mensagemImportada.deleteMany).not.toHaveBeenCalled();
    });

    it('cliente importado que ja conversou trava o desfazer', async () => {
      tx.importacao.findFirst
        .mockResolvedValueOnce({ ...importacao('i1'), completados: [], etiquetasCriadas: [] })
        .mockResolvedValueOnce(null);
      tx.cliente.count.mockResolvedValue(1);

      await expect(service.desfazer(EMPRESA, 'i1', operador)).rejects.toThrow(
        '1 cliente desta importação já conversou, agendou ou foi alterado por aqui',
      );
      expect(tx.cliente.deleteMany).not.toHaveBeenCalled();
    });

    it('ja desfeita da conflito; inexistente da 404', async () => {
      tx.importacao.findFirst.mockResolvedValueOnce({
        ...importacao('i1', { desfeitaEm: new Date() }),
        completados: [],
        etiquetasCriadas: [],
      });
      await expect(service.desfazer(EMPRESA, 'i1', operador)).rejects.toBeInstanceOf(
        ConflictException,
      );

      tx.importacao.findFirst.mockResolvedValueOnce(null);
      await expect(service.desfazer(EMPRESA, 'i9', operador)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(auditoria.registrar).not.toHaveBeenCalled();
    });
  });
});
