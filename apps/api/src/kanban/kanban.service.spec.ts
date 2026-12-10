import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  MotivoPerda,
  PapelUsuario,
  RemetenteMensagem,
  StatusConversa,
  StatusEntrega,
  StatusFunil,
} from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { UnidadesService } from '../unidades/unidades.service';
import { CARTOES_POR_COLUNA, COLUNAS, KanbanService, rotulo } from './kanban.service';

const CLINICA = 'clinica-1';

const ana: UsuarioAutenticado = {
  id: 'usuario-1',
  clinicaId: CLINICA,
  papel: PapelUsuario.ATENDENTE,
  email: 'ana@clinica.local',
};

function clienteBase(parcial: Record<string, unknown> = {}) {
  return {
    id: 'cliente-1',
    nome: 'Marina',
    telefone: '5511970000101',
    origem: 'Facebook',
    tratamento: 'Implante',
    statusFunil: StatusFunil.NOVO_LEAD,
    retomarEm: null,
    motivoPerda: null,
    atualizadoEm: new Date('2026-08-18T12:00:00.000Z'),
    conversas: [
      {
        id: 'conversa-1',
        status: StatusConversa.AGUARDANDO,
        atendenteId: null,
      },
    ],
    ...parcial,
  };
}

describe('KanbanService', () => {
  const cliente = {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    groupBy: jest.fn(),
    count: jest.fn(),
  };
  const mensagem = { create: jest.fn() };
  const escopado = { cliente, mensagem };
  const prisma = { paraClinica: jest.fn(() => escopado) };
  const realtime = { broadcastParaClinica: jest.fn() };
  const unidades = { filtroDeConversas: jest.fn() };

  let service: KanbanService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.paraClinica.mockReturnValue(escopado);
    cliente.findMany.mockImplementation(
      async ({ where, take }: { where?: { statusFunil?: StatusFunil }; take?: number } = {}) => {
        // O Postgres so devolve o que o `where` pede e no maximo o `take`: sem
        // isso o mock entregaria cartao de NOVO_LEAD para as sete colunas.
        const linhas =
          where?.statusFunil && where.statusFunil !== StatusFunil.NOVO_LEAD
            ? []
            : [clienteBase()];

        return take === undefined ? linhas : linhas.slice(0, take);
      },
    );
    cliente.groupBy.mockResolvedValue([
      { statusFunil: StatusFunil.NOVO_LEAD, _count: { _all: 1 } },
    ]);
    cliente.findUnique.mockResolvedValue(clienteBase());
    cliente.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      ...clienteBase(),
      ...data,
    }));
    mensagem.create.mockResolvedValue({ id: 'nota-1' });

    service = new KanbanService(
      prisma as unknown as PrismaService,
      realtime as unknown as RealtimeGateway,
      unidades as unknown as UnidadesService,
    );
    unidades.filtroDeConversas.mockResolvedValue(null);
  });

  describe('quadro', () => {
    it('devolve as sete colunas da ETP7, sempre na mesma ordem', async () => {
      const quadro = await service.quadro(ana);

      expect(quadro.map((coluna) => coluna.status)).toEqual(COLUNAS);
    });

    it('coloca o cartao na coluna do status do cliente', async () => {
      const quadro = await service.quadro(ana);
      const novos = quadro.find((c) => c.status === StatusFunil.NOVO_LEAD);

      expect(novos?.cartoes).toHaveLength(1);
      expect(novos?.cartoes[0]).toMatchObject({
        clienteId: 'cliente-1',
        nome: 'Marina',
        origem: 'Facebook',
        conversaId: 'conversa-1',
      });
    });

    it('base importada sem etapa e sem conversa fica fora do quadro (Lote 10)', async () => {
      await service.quadro(ana);

      const parada = {
        NOT: {
          importacaoId: { not: null },
          statusFunil: StatusFunil.NOVO_LEAD,
          conversas: { none: {} },
        },
      };

      expect(cliente.groupBy.mock.calls[0][0].where.AND).toContainEqual(parada);
      for (const [consulta] of cliente.findMany.mock.calls) {
        expect(consulta.where.AND).toContainEqual(parada);
      }
    });

    it('a busca continua achando o contato importado', async () => {
      await service.quadro(ana, { busca: 'marina' });

      expect(cliente.findMany.mock.calls[0][0].where).toBeUndefined();
    });

    it('coluna vazia vem com lista vazia, e nao ausente', async () => {
      const quadro = await service.quadro(ana);
      const perdido = quadro.find((c) => c.status === StatusFunil.PERDIDO);

      expect(perdido).toEqual({
        status: StatusFunil.PERDIDO,
        total: 0,
        cartoes: [],
      });
    });

    it('total vem do groupBy, para o painel saber o que ficou fora da pagina', async () => {
      cliente.groupBy.mockResolvedValue([
        { statusFunil: StatusFunil.NOVO_LEAD, _count: { _all: 137 } },
      ]);

      const quadro = await service.quadro(ana);

      expect(quadro[0].total).toBe(137);
      expect(quadro[0].cartoes).toHaveLength(1);
    });

    it('limita a quantidade de cartoes por coluna', async () => {
      cliente.findMany.mockImplementation(
        async ({ take }: { take?: number } = {}) =>
          Array.from({ length: CARTOES_POR_COLUNA + 10 }, (_, indice) =>
            clienteBase({ id: `cliente-${indice}` }),
          ).slice(0, take),
      );

      const quadro = await service.quadro(ana);

      expect(quadro[0].cartoes).toHaveLength(CARTOES_POR_COLUNA);
    });

    it('pede o teto ao banco, e nao corta depois de trazer tudo', async () => {
      await service.quadro(ana);

      const leiturasDeColuna = cliente.findMany.mock.calls.filter(
        ([args]: [{ where?: { statusFunil?: StatusFunil } }]) =>
          args?.where?.statusFunil !== undefined,
      );

      expect(leiturasDeColuna).toHaveLength(COLUNAS.length);
      for (const [args] of leiturasDeColuna) {
        expect(args.take).toBe(CARTOES_POR_COLUNA);
      }
    });

    it('coluna cheia nao pode roubar os cartoes das outras', async () => {
      // O que acontece de verdade numa clinica em uso: NOVO_LEAD acumula os
      // cadastros mexidos por ultimo, e CONCLUIDO/PERDIDO sao estados terminais
      // que ninguem toca mais — entao caem para o fim de qualquer ordenacao por
      // `atualizadoEm`. Uma leitura unica com teto global entregaria a coluna
      // terminal vazia com o cabecalho dizendo que ha 40 cartoes la.
      cliente.groupBy.mockResolvedValue([
        { statusFunil: StatusFunil.NOVO_LEAD, _count: { _all: 400 } },
        { statusFunil: StatusFunil.CONCLUIDO, _count: { _all: 40 } },
      ]);
      cliente.findMany.mockImplementation(
        async ({ where }: { where?: { statusFunil?: StatusFunil } }) => {
          const status = where?.statusFunil ?? StatusFunil.NOVO_LEAD;
          const quantos = status === StatusFunil.CONCLUIDO ? 40 : 400;

          return Array.from({ length: Math.min(quantos, CARTOES_POR_COLUNA) }, (_, i) =>
            clienteBase({ id: `${status}-${i}`, statusFunil: status }),
          );
        },
      );

      const quadro = await service.quadro(ana);
      const concluido = quadro.find((c) => c.status === StatusFunil.CONCLUIDO);

      expect(concluido?.total).toBe(40);
      expect(concluido?.cartoes).toHaveLength(40);
    });

    it('cliente sem conversa aberta vira cartao sem link de conversa', async () => {
      cliente.findMany.mockResolvedValue([clienteBase({ conversas: [] })]);

      const quadro = await service.quadro(ana);

      expect(quadro[0].cartoes[0]).toMatchObject({
        conversaId: null,
        statusConversa: null,
      });
    });

    // Com `nome` cifrado (ETP15) a busca deixou de ser filtro de SQL: o quadro
    // varre uma janela maior e filtra em memoria, depois de decifrar.
    it('busca por nome filtra em memoria e nao no banco', async () => {
      cliente.findMany.mockResolvedValue([
        clienteBase(),
        clienteBase({ id: 'cliente-2', nome: 'Joana', telefone: '5511970000202' }),
      ]);

      const quadro = await service.quadro(ana, { busca: ' Marina ' });

      expect(cliente.findMany.mock.calls[0][0].where).toBeUndefined();
      expect(cliente.groupBy).not.toHaveBeenCalled();

      const novos = quadro.find((coluna) => coluna.status === StatusFunil.NOVO_LEAD);
      expect(novos?.cartoes.map((cartao) => cartao.nome)).toEqual(['Marina']);
      // Com busca, o total tambem sai do que sobrou do filtro em memoria.
      expect(novos?.total).toBe(1);
    });

    it('busca tambem acha pelo telefone, que segue em claro', async () => {
      const quadro = await service.quadro(ana, { busca: '70000101' });

      expect(
        quadro.find((coluna) => coluna.status === StatusFunil.NOVO_LEAD)?.cartoes,
      ).toHaveLength(1);
    });

    it('busca ignora acento e caixa do nome', async () => {
      cliente.findMany.mockResolvedValue([clienteBase({ nome: 'Mônica' })]);

      const quadro = await service.quadro(ana, { busca: 'monica' });

      expect(
        quadro.find((coluna) => coluna.status === StatusFunil.NOVO_LEAD)?.cartoes,
      ).toHaveLength(1);
    });
  });

  describe('mover', () => {
    it('muda a coluna do cliente', async () => {
      const cartao = await service.mover(ana, 'cliente-1', StatusFunil.AGENDADO);

      expect(cliente.update).toHaveBeenCalledWith({
        where: { id: 'cliente-1' },
        data: { statusFunil: StatusFunil.AGENDADO },
      });
      expect(cartao.clienteId).toBe('cliente-1');
    });

    it('registra a mudanca no historico da conversa aberta', async () => {
      await service.mover(ana, 'cliente-1', StatusFunil.AGENDADO);

      expect(mensagem.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            remetente: RemetenteMensagem.SISTEMA,
            statusEntrega: StatusEntrega.INTERNA,
            texto: 'Funil: Novos Leads → Agendado (por ana@clinica.local).',
          }),
        }),
      );
    });

    describe('orcamento e perda (Lote 2)', () => {
      it('orcamento guarda o dia de retomar e zera o lembrete', async () => {
        const cartao = await service.mover(
          ana,
          'cliente-1',
          StatusFunil.ORCAMENTO,
          { retomarEm: '2026-12-15' },
        );

        expect(cliente.update).toHaveBeenCalledWith({
          where: { id: 'cliente-1' },
          data: {
            statusFunil: StatusFunil.ORCAMENTO,
            retomarEm: new Date('2026-12-15T00:00:00.000Z'),
            retomarLembradoEm: null,
          },
        });
        expect(mensagem.create.mock.calls[0][0].data.texto).toBe(
          'Funil: Novos Leads → Orçamento, retomar em 15/12/2026 (por ana@clinica.local).',
        );
        expect(cartao.retomarEm).toBe('2026-12-15');
      });

      it('ja em orcamento, mudar so a data tambem grava', async () => {
        cliente.findUnique.mockResolvedValue(
          clienteBase({ statusFunil: StatusFunil.ORCAMENTO }),
        );

        await service.mover(ana, 'cliente-1', StatusFunil.ORCAMENTO, {
          retomarEm: '2026-12-20',
        });

        expect(cliente.update).toHaveBeenCalled();
      });

      it('recusa data que nao existe', async () => {
        await expect(
          service.mover(ana, 'cliente-1', StatusFunil.ORCAMENTO, {
            retomarEm: '2026-02-30',
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
      });

      it('perda exige o motivo', async () => {
        await expect(
          service.mover(ana, 'cliente-1', StatusFunil.PERDIDO),
        ).rejects.toThrow('Informe o motivo da perda');
        expect(cliente.update).not.toHaveBeenCalled();
      });

      it('perda guarda motivo e momento, e o historico diz o motivo', async () => {
        const cartao = await service.mover(ana, 'cliente-1', StatusFunil.PERDIDO, {
          motivoPerda: MotivoPerda.PRECO,
        });

        expect(cliente.update.mock.calls[0][0].data).toMatchObject({
          statusFunil: StatusFunil.PERDIDO,
          motivoPerda: MotivoPerda.PRECO,
          perdidoEm: expect.any(Date),
        });
        expect(mensagem.create.mock.calls[0][0].data.texto).toBe(
          'Funil: Novos Leads → Perdido: preço (por ana@clinica.local).',
        );
        expect(cartao.motivoPerda).toBe(MotivoPerda.PRECO);
      });
    });

    it('avisa o painel para o quadro de todo mundo mexer junto', async () => {
      await service.mover(ana, 'cliente-1', StatusFunil.AGENDADO);

      expect(realtime.broadcastParaClinica).toHaveBeenCalledWith(
        CLINICA,
        'kanban:cartao-movido',
        expect.objectContaining({
          clienteId: 'cliente-1',
          de: StatusFunil.NOVO_LEAD,
          para: StatusFunil.AGENDADO,
        }),
      );
    });

    it('mover para a mesma coluna nao gera nota nem escrita', async () => {
      await service.mover(ana, 'cliente-1', StatusFunil.NOVO_LEAD);

      expect(cliente.update).not.toHaveBeenCalled();
      expect(mensagem.create).not.toHaveBeenCalled();
      expect(realtime.broadcastParaClinica).not.toHaveBeenCalled();
    });

    it('cliente sem conversa aberta muda de coluna do mesmo jeito', async () => {
      cliente.findUnique.mockResolvedValue(clienteBase({ conversas: [] }));

      const cartao = await service.mover(ana, 'cliente-1', StatusFunil.CONCLUIDO);

      expect(cliente.update).toHaveBeenCalled();
      expect(mensagem.create).not.toHaveBeenCalled();
      expect(cartao.conversaId).toBeNull();
    });

    it('permite qualquer transicao, inclusive voltar no funil', async () => {
      cliente.findUnique.mockResolvedValue(
        clienteBase({ statusFunil: StatusFunil.CONCLUIDO }),
      );

      await service.mover(ana, 'cliente-1', StatusFunil.EM_ATENDIMENTO);

      expect(cliente.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { statusFunil: StatusFunil.EM_ATENDIMENTO },
        }),
      );
    });

    it('cliente inexistente devolve 404', async () => {
      cliente.findUnique.mockResolvedValue(null);

      await expect(
        service.mover(ana, 'cliente-1', StatusFunil.ORCAMENTO),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  it('usa o cliente Prisma escopado na clinica', async () => {
    await service.quadro(ana);

    expect(prisma.paraClinica).toHaveBeenCalledWith(CLINICA);
  });

  describe('equipe por unidade (Lote 5)', () => {
    const SO_SUL = { OR: [{ unidadeId: null }, { unidadeId: { in: ['sul'] } }] };

    beforeEach(() => unidades.filtroDeConversas.mockResolvedValue(SO_SUL));

    it('o quadro traz so pacientes com conversa que a pessoa enxerga', async () => {
      await service.quadro(ana);

      const consulta = cliente.findMany.mock.calls[0][0];
      expect(consulta.where.AND[0]).toEqual({
        OR: [{ conversas: { none: {} } }, { conversas: { some: SO_SUL } }],
      });
      expect(consulta.include.conversas.where).toEqual({
        status: { not: StatusConversa.ENCERRADA },
        AND: [SO_SUL],
      });
      expect(cliente.groupBy.mock.calls[0][0].where.AND[0]).toEqual({
        OR: [{ conversas: { none: {} } }, { conversas: { some: SO_SUL } }],
      });
    });

    it('nao move paciente que so tem conversa de outra unidade', async () => {
      cliente.count.mockResolvedValue(0);

      await expect(
        service.mover(ana, 'cliente-1', StatusFunil.EM_ATENDIMENTO),
      ).rejects.toThrow(NotFoundException);
      expect(cliente.update).not.toHaveBeenCalled();
    });
  });
});

describe('rotulo', () => {
  it('usa os nomes das colunas como a ETP7 escreveu', () => {
    expect(rotulo(StatusFunil.NOVO_LEAD)).toBe('Novos Leads');
    expect(rotulo(StatusFunil.ORCAMENTO)).toBe('Orçamento');
    expect(rotulo(StatusFunil.CONCLUIDO)).toBe('Concluído');
    expect(rotulo(StatusFunil.FALTOU)).toBe('Faltou');
  });
});
