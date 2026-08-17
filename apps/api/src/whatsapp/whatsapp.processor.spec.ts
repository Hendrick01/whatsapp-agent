import { Prisma, StatusEntrega, TipoMensagem } from '@prisma/client';
import { Job } from 'bullmq';
import { IdentificacaoService } from '../atendimento/identificacao.service';
import { PrismaService } from '../prisma/prisma.service';
import { WhatsappEventoPayload } from '../queue/queue.constants';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { EventoWebhookSerializado } from './payload';
import { WhatsappProcessor } from './whatsapp.processor';

const CLINICA_ID = 'clinica-1';

const mensagemRecebida: EventoWebhookSerializado = {
  tipo: 'MENSAGEM_RECEBIDA',
  chaveDedup: 'msg:wamid.ABC',
  waMessageId: 'wamid.ABC',
  telefone: '5511987654321',
  nomePerfil: 'Maria',
  tipoMensagem: TipoMensagem.TEXTO,
  texto: 'Ola',
  enviadaEm: '2026-08-17T12:00:00.000Z',
  payload: { mensagem: { id: 'wamid.ABC' } },
};

const statusEntregue: EventoWebhookSerializado = {
  tipo: 'STATUS_MENSAGEM',
  chaveDedup: 'status:wamid.SAIU:ENTREGUE',
  waMessageId: 'wamid.SAIU',
  telefone: '5511987654321',
  status: StatusEntrega.ENTREGUE,
  ocorridoEm: '2026-08-17T12:00:00.000Z',
  payload: { status: { id: 'wamid.SAIU' } },
};

function job(evento: EventoWebhookSerializado): Job<WhatsappEventoPayload> {
  return {
    id: '1',
    name: 'evento',
    data: {
      clinicaId: CLINICA_ID,
      evento,
      recebidoEm: '2026-08-17T12:00:01.000Z',
    },
  } as Job<WhatsappEventoPayload>;
}

function erroP2002(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('unique', {
    code: 'P2002',
    clientVersion: '6',
  });
}

describe('WhatsappProcessor', () => {
  const webhookEvento = {
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  };
  const mensagem = { updateMany: jest.fn() };
  const escopado = { webhookEvento, mensagem };
  const prisma = { paraClinica: jest.fn(() => escopado) };
  const realtime = { broadcastParaClinica: jest.fn() };
  const identificacao = { processarMensagem: jest.fn() };

  let processor: WhatsappProcessor;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.paraClinica.mockReturnValue(escopado);
    webhookEvento.findUnique.mockResolvedValue(null);
    webhookEvento.create.mockResolvedValue({ id: 'evento-1' });
    mensagem.updateMany.mockResolvedValue({ count: 0 });
    webhookEvento.update.mockResolvedValue({ id: 'evento-1' });
    identificacao.processarMensagem.mockResolvedValue({
      conversaId: 'conversa-1',
      duplicada: false,
    });

    processor = new WhatsappProcessor(
      prisma as unknown as PrismaService,
      realtime as unknown as RealtimeGateway,
      identificacao as unknown as IdentificacaoService,
    );
  });

  it('usa o cliente Prisma escopado na clinica do job', async () => {
    await processor.process(job(mensagemRecebida));

    expect(prisma.paraClinica).toHaveBeenCalledWith(CLINICA_ID);
  });

  it('grava o evento pendente e deixa a identificacao concluir', async () => {
    const resultado = await processor.process(job(mensagemRecebida));

    expect(resultado).toMatchObject({ duplicado: false, eventoId: 'evento-1' });
    expect(webhookEvento.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          clinicaId: CLINICA_ID,
          tipo: 'MENSAGEM_RECEBIDA',
          chaveDedup: 'msg:wamid.ABC',
          waMessageId: 'wamid.ABC',
          telefone: '5511987654321',
          processadoEm: null,
        }),
      }),
    );
  });

  it('avisa o painel da clinica sobre a mensagem recebida', async () => {
    await processor.process(job(mensagemRecebida));

    expect(realtime.broadcastParaClinica).toHaveBeenCalledWith(
      CLINICA_ID,
      'whatsapp:mensagem-recebida',
      expect.objectContaining({
        eventoId: 'evento-1',
        telefone: '5511987654321',
        texto: 'Ola',
      }),
    );
  });

  it('ignora evento que ja foi gravado antes', async () => {
    webhookEvento.findUnique.mockResolvedValue({ id: 'evento-antigo' });

    const resultado = await processor.process(job(mensagemRecebida));

    expect(resultado).toEqual({ duplicado: true, eventoId: 'evento-antigo' });
    expect(webhookEvento.create).not.toHaveBeenCalled();
    expect(realtime.broadcastParaClinica).not.toHaveBeenCalled();
  });

  it('trata a unique violada como duplicata, nao como falha', async () => {
    webhookEvento.create.mockRejectedValue(erroP2002());

    const resultado = await processor.process(job(mensagemRecebida));

    expect(resultado).toEqual({ duplicado: true });
    expect(realtime.broadcastParaClinica).not.toHaveBeenCalled();
  });

  it('propaga erro de banco para o BullMQ tentar de novo', async () => {
    webhookEvento.create.mockRejectedValue(new Error('connection refused'));

    await expect(processor.process(job(mensagemRecebida))).rejects.toThrow(
      'connection refused',
    );
  });

  it('aplica o status de entrega e conclui o evento', async () => {
    mensagem.updateMany.mockResolvedValue({ count: 1 });

    const resultado = await processor.process(job(statusEntregue));

    expect(mensagem.updateMany).toHaveBeenCalledWith({
      where: {
        waMessageId: 'wamid.SAIU',
        statusEntrega: {
          in: expect.arrayContaining([
            StatusEntrega.PENDENTE,
            StatusEntrega.ENVIADA,
          ]),
        },
      },
      data: { statusEntrega: StatusEntrega.ENTREGUE },
    });
    expect(resultado.mensagensAtualizadas).toBe(1);
    expect(webhookEvento.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ processadoEm: expect.any(Date) }),
      }),
    );
  });

  it('nao deixa o status regredir uma mensagem ja lida', async () => {
    await processor.process(job(statusEntregue));

    const { where } = mensagem.updateMany.mock.calls[0][0];
    expect(where.statusEntrega.in).not.toContain(StatusEntrega.LIDA);
    expect(where.statusEntrega.in).not.toContain(StatusEntrega.FALHOU);
  });

  it('registra o motivo quando a Meta reporta falha de entrega', async () => {
    const falha: EventoWebhookSerializado = {
      ...statusEntregue,
      chaveDedup: 'status:wamid.SAIU:FALHOU',
      status: StatusEntrega.FALHOU,
      erro: '131047 - fora da janela de 24 horas',
    };

    await processor.process(job(falha));

    expect(mensagem.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          statusEntrega: StatusEntrega.FALHOU,
          erro: '131047 - fora da janela de 24 horas',
        },
      }),
    );
  });

  it('aplica o efeito antes de gravar o evento, para o retry nao perder o status', async () => {
    const ordem: string[] = [];
    mensagem.updateMany.mockImplementation(async () => {
      ordem.push('status');
      return { count: 1 };
    });
    webhookEvento.create.mockImplementation(async () => {
      ordem.push('evento');
      return { id: 'evento-1' };
    });

    await processor.process(job(statusEntregue));

    expect(ordem).toEqual(['status', 'evento']);
  });

  it('entrega a mensagem recebida para a identificacao, com a data reconstruida', async () => {
    const resultado = await processor.process(job(mensagemRecebida));

    expect(identificacao.processarMensagem).toHaveBeenCalledWith(
      CLINICA_ID,
      expect.objectContaining({
        waMessageId: 'wamid.ABC',
        enviadaEm: new Date('2026-08-17T12:00:00.000Z'),
      }),
      'evento-1',
    );
    expect(resultado.conversaId).toBe('conversa-1');
  });

  it('nao chama a identificacao para callback de status', async () => {
    await processor.process(job(statusEntregue));

    expect(identificacao.processarMensagem).not.toHaveBeenCalled();
  });

  it('registra o motivo no evento quando a identificacao falha, e propaga', async () => {
    identificacao.processarMensagem.mockRejectedValue(
      new Error('banco fora do ar'),
    );

    await expect(processor.process(job(mensagemRecebida))).rejects.toThrow(
      'banco fora do ar',
    );

    expect(webhookEvento.update).toHaveBeenCalledWith({
      where: { id: 'evento-1' },
      data: { erro: 'banco fora do ar' },
    });
  });

  it('nao esconde a falha da identificacao se o registro do erro tambem falhar', async () => {
    identificacao.processarMensagem.mockRejectedValue(new Error('falha real'));
    webhookEvento.update.mockRejectedValue(new Error('banco inacessivel'));

    await expect(processor.process(job(mensagemRecebida))).rejects.toThrow(
      'falha real',
    );
  });

  it('notificacao avulsa e apenas registrada, sem broadcast', async () => {
    const outro: EventoWebhookSerializado = {
      tipo: 'OUTRO',
      campo: 'message_template_status_update',
      chaveDedup: 'outro:message_template_status_update:abc',
      payload: { event: 'APPROVED' },
    };

    const resultado = await processor.process(job(outro));

    expect(resultado.duplicado).toBe(false);
    expect(realtime.broadcastParaClinica).not.toHaveBeenCalled();
    expect(webhookEvento.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tipo: 'OUTRO',
          waMessageId: null,
          telefone: null,
          processadoEm: expect.any(Date),
        }),
      }),
    );
  });
});
