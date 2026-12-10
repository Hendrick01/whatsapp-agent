import {
  CanalCampanha,
  StatusConversa,
  StatusFunil,
  TipoMensagem,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { EventoMensagemRecebida } from '../whatsapp/payload';
import { IdentificacaoService } from './identificacao.service';

const CLINICA = 'clinica-1';
const TELEFONE = '5511987654321';

function evento(
  parcial: Partial<EventoMensagemRecebida> = {},
): EventoMensagemRecebida {
  return {
    tipo: 'MENSAGEM_RECEBIDA',
    chaveDedup: 'msg:wamid.NOVA',
    waMessageId: 'wamid.NOVA',
    telefone: TELEFONE,
    nomePerfil: 'Maria Souza',
    tipoMensagem: TipoMensagem.TEXTO,
    texto: 'Bom dia, queria um horario',
    enviadaEm: new Date('2026-08-17T12:00:00.000Z'),
    payload: {},
    ...parcial,
  };
}

describe('IdentificacaoService', () => {
  const cliente = {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  };
  const conversa = { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() };
  const mensagem = { findUnique: jest.fn(), create: jest.fn() };
  const campanha = { findUnique: jest.fn(), upsert: jest.fn() };
  const webhookEvento = { update: jest.fn() };
  const unidade = { findFirst: jest.fn() };

  const escopado = {
    cliente,
    conversa,
    mensagem,
    campanha,
    webhookEvento,
    unidade,
    $transaction: (fn: (tx: unknown) => unknown) => fn(escopado),
  };
  const prisma = { paraClinica: jest.fn(() => escopado) };
  const realtime = { broadcastParaClinica: jest.fn() };

  let service: IdentificacaoService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.paraClinica.mockReturnValue(escopado);

    mensagem.findUnique.mockResolvedValue(null);
    mensagem.create.mockResolvedValue({ id: 'mensagem-1' });
    cliente.findUnique.mockResolvedValue(null);
    cliente.findFirst.mockResolvedValue(null);
    cliente.create.mockResolvedValue({
      id: 'cliente-1',
      nome: 'Maria Souza',
      tratamento: null,
      statusFunil: StatusFunil.NOVO_LEAD,
    });
    conversa.findFirst.mockResolvedValue(null);
    conversa.create.mockImplementation(
      async ({ data }: { data: { status: StatusConversa } }) => ({
        id: 'conversa-1',
        status: data.status,
      }),
    );
    conversa.update.mockResolvedValue({
      id: 'conversa-1',
      status: StatusConversa.BOT,
    });
    campanha.findUnique.mockResolvedValue({ id: 'campanha-organica' });
    campanha.upsert.mockResolvedValue({ id: 'campanha-nova' });

    service = new IdentificacaoService(
      prisma as unknown as PrismaService,
      realtime as unknown as RealtimeGateway,
    );
  });

  describe('lead novo', () => {
    it('cria cliente, conversa e mensagem e conclui o evento', async () => {
      const resultado = await service.processarMensagem(
        CLINICA,
        evento(),
        'evento-1',
      );

      expect(resultado).toMatchObject({
        clienteId: 'cliente-1',
        conversaId: 'conversa-1',
        mensagemId: 'mensagem-1',
        duplicada: false,
        novoCliente: true,
        recorrente: false,
        novaConversa: true,
      });

      expect(cliente.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            clinicaId: CLINICA,
            telefone: TELEFONE,
            nome: 'Maria Souza',
            origem: 'Orgânico',
          }),
        }),
      );
      expect(webhookEvento.update).toHaveBeenCalledWith({
        where: { id: 'evento-1' },
        data: { processadoEm: expect.any(Date), erro: null },
      });
    });

    it('manda o lead novo para a triagem do bot (ETP11)', async () => {
      const resultado = await service.processarMensagem(CLINICA, evento());

      expect(resultado.statusConversa).toBe(StatusConversa.BOT);
    });

    it('abre a janela de 24h com a data da mensagem do cliente (ETP2)', async () => {
      await service.processarMensagem(CLINICA, evento());

      expect(conversa.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            naoLidas: 1,
            ultimaMensagemEm: new Date('2026-08-17T12:00:00.000Z'),
            ultimaMensagemClienteEm: new Date('2026-08-17T12:00:00.000Z'),
          }),
        }),
      );
    });

    it('guarda a midia recebida na mensagem', async () => {
      await service.processarMensagem(
        CLINICA,
        evento({
          tipoMensagem: TipoMensagem.DOCUMENTO,
          midia: { id: 'media-1', mime: 'application/pdf', nome: 'exame.pdf' },
        }),
      );

      expect(mensagem.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            tipo: TipoMensagem.DOCUMENTO,
            arquivoId: 'media-1',
            arquivoMime: 'application/pdf',
            arquivoNome: 'exame.pdf',
          }),
        }),
      );
    });

    it('avisa o painel da clinica', async () => {
      await service.processarMensagem(CLINICA, evento());

      expect(realtime.broadcastParaClinica).toHaveBeenCalledWith(
        CLINICA,
        'atendimento:mensagem',
        expect.objectContaining({
          conversaId: 'conversa-1',
          telefone: TELEFONE,
          novoCliente: true,
          origem: 'Orgânico',
        }),
      );
    });
  });

  describe('atribuicao de origem (ETP10)', () => {
    it('liga o lead organico a campanha "Orgânico" do seed', async () => {
      const resultado = await service.processarMensagem(CLINICA, evento());

      expect(campanha.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { clinicaId_nome: { clinicaId: CLINICA, nome: 'Orgânico' } },
        }),
      );
      expect(resultado.campanhaId).toBe('campanha-organica');
    });

    it('cria a campanha do anuncio ainda nao cadastrado', async () => {
      const resultado = await service.processarMensagem(
        CLINICA,
        evento({
          referral: {
            source_id: '120210000000000',
            source_url: 'https://fb.me/x',
            headline: 'Implante com 20% off',
          },
        }),
      );

      expect(campanha.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            clinicaId_metaAnuncioId: {
              clinicaId: CLINICA,
              metaAnuncioId: '120210000000000',
            },
          },
          create: expect.objectContaining({
            nome: 'Implante com 20% off',
            canal: CanalCampanha.FACEBOOK,
            metaAnuncioId: '120210000000000',
          }),
        }),
      );
      expect(resultado.campanhaId).toBe('campanha-nova');
      expect(resultado.origem.fonte).toBe('REFERRAL');
    });

    it('grava o referral cru na conversa, para auditoria da atribuicao', async () => {
      const referral = { source_id: '1', headline: 'X' };

      await service.processarMensagem(CLINICA, evento({ referral }));

      expect(conversa.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ referral }),
        }),
      );
    });

    it('nao cria campanha quando a origem vem so do texto do link', async () => {
      const resultado = await service.processarMensagem(
        CLINICA,
        evento({ texto: 'FACEBOOK' }),
      );

      expect(campanha.upsert).not.toHaveBeenCalled();
      expect(campanha.findUnique).not.toHaveBeenCalled();
      expect(resultado.campanhaId).toBeUndefined();
      expect(resultado.origem.rotulo).toBe('Facebook');
    });
  });

  describe('paciente recorrente (ETP1)', () => {
    const cadastrado = {
      id: 'cliente-9',
      nome: 'Joao Silva',
      tratamento: 'Implante',
      statusFunil: StatusFunil.CONCLUIDO,
      // Desde a Fase 14 o consentimento (ETP15) faz parte do cadastro completo:
      // sem ele, ate o paciente conhecido volta ao bot para aceitar.
      consentimentoEm: new Date('2026-07-01T12:00:00.000Z'),
    };

    it('reconhece pelo telefone e vai direto para a fila, sem triagem', async () => {
      cliente.findUnique.mockResolvedValue(cadastrado);

      const resultado = await service.processarMensagem(CLINICA, evento());

      expect(resultado).toMatchObject({
        clienteId: 'cliente-9',
        recorrente: true,
        novoCliente: false,
      });
      expect(cliente.create).not.toHaveBeenCalled();
      expect(conversa.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: StatusConversa.AGUARDANDO }),
        }),
      );
    });

    it('acha o cadastro guardado sem o nono quando a Meta entrega com ele (Lote 10)', async () => {
      const semNono = '551187654321';
      cliente.findFirst.mockResolvedValue({
        ...cadastrado,
        telefone: semNono,
        statusFunil: StatusFunil.ORCAMENTO,
      });
      cliente.update.mockImplementation(async ({ data }) => ({
        ...cadastrado,
        ...data,
        statusFunil: StatusFunil.ORCAMENTO,
      }));

      const resultado = await service.processarMensagem(CLINICA, evento());

      expect(cliente.findFirst).toHaveBeenCalledWith({
        where: { telefone: { in: [semNono] }, anonimizadoEm: null },
      });
      // O cadastro passa a ter o telefone que a Meta usa.
      expect(cliente.update).toHaveBeenCalledWith({
        where: { id: 'cliente-9' },
        data: { telefone: TELEFONE },
      });
      expect(cliente.create).not.toHaveBeenCalled();
      expect(resultado).toMatchObject({ clienteId: 'cliente-9', recorrente: true });
    });

    it('telefone que nao existe em forma nenhuma cria o cadastro', async () => {
      await service.processarMensagem(CLINICA, evento());

      expect(cliente.findFirst).toHaveBeenCalled();
      expect(cliente.update).not.toHaveBeenCalled();
      expect(cliente.create).toHaveBeenCalled();
    });

    it('tira do estado terminal do kanban quem volta a falar', async () => {
      cliente.findUnique.mockResolvedValue(cadastrado);

      await service.processarMensagem(CLINICA, evento());

      expect(cliente.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { statusFunil: StatusFunil.EM_ATENDIMENTO },
        }),
      );
    });

    it('nao mexe no funil de quem ja esta em andamento', async () => {
      cliente.findUnique.mockResolvedValue({
        ...cadastrado,
        statusFunil: StatusFunil.ORCAMENTO,
      });

      await service.processarMensagem(CLINICA, evento());

      expect(cliente.update).not.toHaveBeenCalled();
    });

    it('preenche o nome que faltava, sem tocar na origem de primeiro contato', async () => {
      cliente.findUnique.mockResolvedValue({
        ...cadastrado,
        nome: null,
        statusFunil: StatusFunil.EM_ATENDIMENTO,
      });

      await service.processarMensagem(CLINICA, evento());

      expect(cliente.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { nome: 'Maria Souza' } }),
      );
    });

    it('lead sem tratamento informado volta para a triagem', async () => {
      // Abandonou o bot antes de dizer o que precisa: mandar para a fila
      // entregaria ao atendente uma conversa sem dado nenhum.
      cliente.findUnique.mockResolvedValue({
        ...cadastrado,
        tratamento: null,
        statusFunil: StatusFunil.NOVO_LEAD,
      });

      const resultado = await service.processarMensagem(CLINICA, evento());

      expect(resultado.statusConversa).toBe(StatusConversa.BOT);
    });

    it('fica na unidade ativa da conversa anterior (Lote 5)', async () => {
      cliente.findUnique.mockResolvedValue(cadastrado);
      conversa.findFirst
        .mockResolvedValueOnce(null) // nenhuma aberta
        .mockResolvedValueOnce({ unidadeId: 'unidade-sul' });

      await service.processarMensagem(CLINICA, evento());

      expect(conversa.findFirst).toHaveBeenLastCalledWith({
        where: { clienteId: 'cliente-9', unidade: { is: { ativa: true } } },
        orderBy: { criadoEm: 'desc' },
        select: { unidadeId: true },
      });
      expect(conversa.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ unidadeId: 'unidade-sul' }),
        }),
      );
    });

    it('a marca do link da unidade vale mais que a conversa anterior', async () => {
      cliente.findUnique.mockResolvedValue(cadastrado);
      unidade.findFirst.mockResolvedValue({ id: 'unidade-centro' });

      await service.processarMensagem(
        CLINICA,
        evento({ texto: 'Olá! Quero atendimento. #centro' }),
      );

      expect(unidade.findFirst).toHaveBeenCalledWith({
        where: { codigo: 'centro', ativa: true },
        select: { id: true },
      });
      expect(conversa.findFirst).toHaveBeenCalledTimes(1); // so a aberta
      expect(conversa.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ unidadeId: 'unidade-centro' }),
        }),
      );
    });

    it('marca de unidade desativada ou que nao existe nao muda nada', async () => {
      unidade.findFirst.mockResolvedValue(null);

      await service.processarMensagem(CLINICA, evento({ texto: 'Oi #velha' }));

      expect(conversa.create.mock.calls[0][0].data).not.toHaveProperty(
        'unidadeId',
      );
    });

    it('paciente novo nao procura unidade anterior', async () => {
      await service.processarMensagem(CLINICA, evento());

      expect(conversa.findFirst).toHaveBeenCalledTimes(1);
      expect(conversa.create.mock.calls[0][0].data).not.toHaveProperty(
        'unidadeId',
      );
    });
  });

  describe('conversa em andamento', () => {
    beforeEach(() => {
      cliente.findUnique.mockResolvedValue({
        id: 'cliente-9',
        nome: 'Joao',
        tratamento: 'Limpeza',
        statusFunil: StatusFunil.EM_ATENDIMENTO,
      });
    });

    it('anexa a mensagem na conversa aberta em vez de abrir outra', async () => {
      conversa.findFirst.mockResolvedValue({
        id: 'conversa-aberta',
        status: StatusConversa.EM_ATENDIMENTO,
        campanhaId: 'campanha-antiga',
        referral: null,
        naoLidas: 2,
        ultimaMensagemEm: new Date('2026-08-17T11:00:00.000Z'),
      });
      conversa.update.mockResolvedValue({
        id: 'conversa-aberta',
        status: StatusConversa.EM_ATENDIMENTO,
      });

      const resultado = await service.processarMensagem(CLINICA, evento());

      expect(conversa.create).not.toHaveBeenCalled();
      expect(resultado.novaConversa).toBe(false);
      expect(conversa.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'conversa-aberta' },
          data: expect.objectContaining({
            naoLidas: { increment: 1 },
            ultimaMensagemEm: new Date('2026-08-17T12:00:00.000Z'),
            ultimaMensagemClienteEm: new Date('2026-08-17T12:00:00.000Z'),
          }),
        }),
      );
    });

    it('o link da unidade preenche a unidade que faltava, sem trocar a que ja tinha (Lote 5)', async () => {
      const aberta = {
        id: 'conversa-aberta',
        status: StatusConversa.BOT,
        campanhaId: null,
        referral: null,
        naoLidas: 0,
        ultimaMensagemEm: new Date('2026-08-17T11:00:00.000Z'),
        unidadeId: null as string | null,
      };
      conversa.findFirst.mockResolvedValue(aberta);
      conversa.update.mockResolvedValue({ id: 'conversa-aberta' });
      unidade.findFirst.mockResolvedValue({ id: 'unidade-sul' });

      await service.processarMensagem(CLINICA, evento({ texto: 'Oi #sul' }));
      expect(conversa.update.mock.calls[0][0].data.unidadeId).toBe(
        'unidade-sul',
      );

      conversa.update.mockClear();
      conversa.findFirst.mockResolvedValue({ ...aberta, unidadeId: 'unidade-centro' });
      await service.processarMensagem(
        CLINICA,
        evento({ texto: 'Oi #sul', waMessageId: 'wamid.Y' }),
      );
      expect(conversa.update.mock.calls[0][0].data).not.toHaveProperty(
        'unidadeId',
      );
    });

    it('paciente que escreve depois de respondido abre outra espera (Lote 2)', async () => {
      conversa.findFirst.mockResolvedValue({
        id: 'conversa-aberta',
        status: StatusConversa.AGUARDANDO,
        campanhaId: null,
        referral: null,
        naoLidas: 0,
        ultimaMensagemEm: new Date('2026-08-17T11:00:00.000Z'),
        esperaDesde: null,
      });
      conversa.update.mockResolvedValue({
        id: 'conversa-aberta',
        status: StatusConversa.AGUARDANDO,
      });

      await service.processarMensagem(CLINICA, evento());

      expect(conversa.update.mock.calls[0][0].data).toMatchObject({
        esperaDesde: new Date('2026-08-17T12:00:00.000Z'),
        alertaSemRespostaEm: null,
        alertaSupervisaoEm: null,
      });
    });

    it('"alo?" de quem ja esperava nao reinicia o relogio', async () => {
      conversa.findFirst.mockResolvedValue({
        id: 'conversa-aberta',
        status: StatusConversa.AGUARDANDO,
        campanhaId: null,
        referral: null,
        naoLidas: 1,
        ultimaMensagemEm: new Date('2026-08-17T11:50:00.000Z'),
        esperaDesde: new Date('2026-08-17T11:50:00.000Z'),
      });
      conversa.update.mockResolvedValue({
        id: 'conversa-aberta',
        status: StatusConversa.AGUARDANDO,
      });

      await service.processarMensagem(CLINICA, evento());

      expect(conversa.update.mock.calls[0][0].data).not.toHaveProperty(
        'esperaDesde',
      );
    });

    it('com o bot, a espera nao comeca: quem responde e a triagem', async () => {
      conversa.findFirst.mockResolvedValue({
        id: 'conversa-aberta',
        status: StatusConversa.BOT,
        campanhaId: null,
        referral: null,
        naoLidas: 0,
        ultimaMensagemEm: null,
        esperaDesde: null,
      });

      await service.processarMensagem(CLINICA, evento());

      expect(conversa.update.mock.calls[0][0].data).not.toHaveProperty(
        'esperaDesde',
      );
    });

    it('nao troca a atribuicao de campanha que a conversa ja tinha', async () => {
      conversa.findFirst.mockResolvedValue({
        id: 'conversa-aberta',
        status: StatusConversa.BOT,
        campanhaId: 'campanha-antiga',
        referral: { source_id: 'antigo' },
        naoLidas: 0,
        ultimaMensagemEm: null,
      });

      await service.processarMensagem(
        CLINICA,
        evento({ referral: { source_id: 'novo', headline: 'Outro' } }),
      );

      const { data } = conversa.update.mock.calls[0][0];
      expect(data.campanhaId).toBeUndefined();
      expect(data.referral).toBeUndefined();
    });

    it('preenche a campanha em conversa aberta que ainda nao tinha', async () => {
      conversa.findFirst.mockResolvedValue({
        id: 'conversa-aberta',
        status: StatusConversa.BOT,
        campanhaId: null,
        referral: null,
        naoLidas: 0,
        ultimaMensagemEm: null,
      });

      await service.processarMensagem(
        CLINICA,
        evento({ referral: { source_id: 'novo', headline: 'Outro' } }),
      );

      const { data } = conversa.update.mock.calls[0][0];
      expect(data.campanhaId).toBe('campanha-nova');
      expect(data.referral).toEqual({ source_id: 'novo', headline: 'Outro' });
    });

    it('evento fora de ordem nao puxa a ultima mensagem para tras', async () => {
      conversa.findFirst.mockResolvedValue({
        id: 'conversa-aberta',
        status: StatusConversa.BOT,
        campanhaId: null,
        referral: null,
        naoLidas: 1,
        ultimaMensagemEm: new Date('2026-08-17T13:00:00.000Z'),
      });

      await service.processarMensagem(CLINICA, evento());

      const { data } = conversa.update.mock.calls[0][0];
      expect(data.ultimaMensagemEm).toEqual(
        new Date('2026-08-17T13:00:00.000Z'),
      );
      // A janela de 24h, porem, reabre com a mensagem do cliente.
      expect(data.ultimaMensagemClienteEm).toEqual(
        new Date('2026-08-17T12:00:00.000Z'),
      );
    });
  });

  describe('reentrega da Meta', () => {
    it('nao duplica mensagem nem incrementa contador', async () => {
      mensagem.findUnique.mockResolvedValue({
        id: 'mensagem-ja-existente',
        conversaId: 'conversa-1',
        conversa: {
          clienteId: 'cliente-1',
          atendenteId: null,
          cliente: { nome: 'Marina' },
        },
      });

      const resultado = await service.processarMensagem(
        CLINICA,
        evento(),
        'evento-1',
      );

      expect(resultado).toMatchObject({
        duplicada: true,
        mensagemId: 'mensagem-ja-existente',
      });
      expect(mensagem.create).not.toHaveBeenCalled();
      expect(conversa.update).not.toHaveBeenCalled();
      expect(cliente.create).not.toHaveBeenCalled();
      expect(realtime.broadcastParaClinica).not.toHaveBeenCalled();
    });

    it('conclui o evento mesmo quando a mensagem ja existia', async () => {
      mensagem.findUnique.mockResolvedValue({
        id: 'mensagem-ja-existente',
        conversaId: 'conversa-1',
        conversa: {
          clienteId: 'cliente-1',
          atendenteId: null,
          cliente: { nome: 'Marina' },
        },
      });

      await service.processarMensagem(CLINICA, evento(), 'evento-1');

      expect(webhookEvento.update).toHaveBeenCalledWith({
        where: { id: 'evento-1' },
        data: { processadoEm: expect.any(Date), erro: null },
      });
    });
  });

  it('usa o cliente Prisma escopado na clinica', async () => {
    await service.processarMensagem(CLINICA, evento());

    expect(prisma.paraClinica).toHaveBeenCalledWith(CLINICA);
  });
});
