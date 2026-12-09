import { Prisma, StatusEntrega, TipoMensagem } from '@prisma/client';
import { Job } from 'bullmq';
import { EntradaService } from '../atendimento/entrada.service';
import { PrismaService } from '../prisma/prisma.service';
import { WhatsappEventoPayload } from '../queue/queue.constants';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { TemplatesService } from '../templates/templates.service';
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
  const entrada = { processarMensagem: jest.fn() };
  const templates = { aplicarEventoDaMeta: jest.fn() };

  let processor: WhatsappProcessor;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.paraClinica.mockReturnValue(escopado);
    webhookEvento.findUnique.mockResolvedValue(null);
    webhookEvento.create.mockResolvedValue({ id: 'evento-1' });
    mensagem.updateMany.mockResolvedValue({ count: 0 });
    webhookEvento.update.mockResolvedValue({ id: 'evento-1' });
    entrada.processarMensagem.mockResolvedValue({
      identificacao: { conversaId: 'conversa-1', duplicada: false },
    });

    processor = new WhatsappProcessor(
      prisma as unknown as PrismaService,
      realtime as unknown as RealtimeGateway,
      entrada as unknown as EntradaService,
      templates as unknown as TemplatesService,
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
    webhookEvento.findUnique.mockResolvedValue({
      id: 'evento-antigo',
      processadoEm: new Date('2026-08-17T12:00:02.000Z'),
    });

    const resultado = await processor.process(job(mensagemRecebida));

    expect(resultado).toEqual({ duplicado: true, eventoId: 'evento-antigo' });
    expect(webhookEvento.create).not.toHaveBeenCalled();
    expect(realtime.broadcastParaClinica).not.toHaveBeenCalled();
  });

  describe('nova tentativa depois de falha (Lote 2)', () => {
    it('mensagem gravada mas nao identificada: a tentativa seguinte retoma', async () => {
      webhookEvento.findUnique.mockResolvedValue({
        id: 'evento-pendente',
        processadoEm: null,
      });

      const resultado = await processor.process(job(mensagemRecebida));

      expect(resultado).toEqual({
        duplicado: false,
        eventoId: 'evento-pendente',
        conversaId: 'conversa-1',
        retomado: true,
      });
      expect(entrada.processarMensagem).toHaveBeenCalledWith(
        CLINICA_ID,
        expect.objectContaining({ waMessageId: 'wamid.ABC' }),
        'evento-pendente',
      );
      // O evento ja existe: nada de gravar outro nem avisar de novo.
      expect(webhookEvento.create).not.toHaveBeenCalled();
      expect(realtime.broadcastParaClinica).not.toHaveBeenCalled();
    });

    it('se a retomada falha de novo, o job falha de novo (e o BullMQ tenta mais)', async () => {
      webhookEvento.findUnique.mockResolvedValue({
        id: 'evento-pendente',
        processadoEm: null,
      });
      entrada.processarMensagem.mockRejectedValue(
        new Error("Can't reach database server"),
      );

      await expect(processor.process(job(mensagemRecebida))).rejects.toThrow(
        "Can't reach database server",
      );
      expect(webhookEvento.update).toHaveBeenCalledWith({
        where: { id: 'evento-pendente' },
        data: { erro: "Can't reach database server" },
      });
    });

    it('status ja gravado continua sendo duplicata', async () => {
      webhookEvento.findUnique.mockResolvedValue({
        id: 'evento-status',
        processadoEm: null,
      });

      const resultado = await processor.process(job(statusEntregue));

      expect(resultado).toEqual({ duplicado: true, eventoId: 'evento-status' });
      expect(mensagem.updateMany).not.toHaveBeenCalled();
    });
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

  describe('cobranca da Meta (Lote 1)', () => {
    const cobrado: EventoWebhookSerializado = {
      ...statusEntregue,
      cobranca: { categoria: 'utility', cobrada: true },
    };

    it('grava categoria e cobranca so na primeira vez que chegam', async () => {
      await processor.process(job(cobrado));

      expect(mensagem.updateMany).toHaveBeenCalledWith({
        where: { waMessageId: 'wamid.SAIU', cobrancaCategoria: null },
        data: { cobrancaCategoria: 'utility', cobrada: true },
      });
    });

    it('grava mesmo quando o status chegou fora de ordem e nao mudou nada', async () => {
      mensagem.updateMany.mockResolvedValue({ count: 0 });

      await processor.process(job(cobrado));

      expect(mensagem.updateMany).toHaveBeenCalledTimes(2);
    });

    it('status sem pricing nao toca a cobranca', async () => {
      await processor.process(job(statusEntregue));

      expect(mensagem.updateMany).toHaveBeenCalledTimes(1);
    });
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

  it('entrega a mensagem recebida ao dominio, com a data reconstruida', async () => {
    const resultado = await processor.process(job(mensagemRecebida));

    expect(entrada.processarMensagem).toHaveBeenCalledWith(
      CLINICA_ID,
      expect.objectContaining({
        waMessageId: 'wamid.ABC',
        enviadaEm: new Date('2026-08-17T12:00:00.000Z'),
      }),
      'evento-1',
    );
    expect(resultado.conversaId).toBe('conversa-1');
  });

  it('nao chama o dominio para callback de status', async () => {
    await processor.process(job(statusEntregue));

    expect(entrada.processarMensagem).not.toHaveBeenCalled();
  });

  it('registra o motivo no evento quando o processamento falha, e propaga', async () => {
    entrada.processarMensagem.mockRejectedValue(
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

  it('nao esconde a falha do processamento se o registro do erro tambem falhar', async () => {
    entrada.processarMensagem.mockRejectedValue(new Error('falha real'));
    webhookEvento.update.mockRejectedValue(new Error('banco inacessivel'));

    await expect(processor.process(job(mensagemRecebida))).rejects.toThrow(
      'falha real',
    );
  });

  describe('notificacao de template (Lote 1)', () => {
    const rejeicao: EventoWebhookSerializado = {
      tipo: 'TEMPLATE',
      campo: 'message_template_status_update',
      chaveDedup: 'tpl:message_template_status_update:abc:clinica-1',
      wabaId: 'waba-1',
      payload: { campo: 'message_template_status_update' },
      nomeTemplate: 'lembrete_consulta',
      idioma: 'pt_BR',
      eventoMeta: 'REJECTED',
      motivo: 'INCORRECT_CATEGORY',
      ocorridoEm: 1765000000000,
    };

    it('aplica no cadastro antes de gravar o evento, e conclui', async () => {
      const ordem: string[] = [];
      templates.aplicarEventoDaMeta.mockImplementation(async () => {
        ordem.push('template');
        return { atualizados: 0 };
      });
      webhookEvento.create.mockImplementation(async () => {
        ordem.push('evento');
        return { id: 'evento-1' };
      });

      await processor.process(job(rejeicao));

      expect(templates.aplicarEventoDaMeta).toHaveBeenCalledWith(
        CLINICA_ID,
        rejeicao,
      );
      expect(ordem).toEqual(['template', 'evento']);
      expect(webhookEvento.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            tipo: 'TEMPLATE',
            waMessageId: null,
            telefone: null,
            processadoEm: expect.any(Date),
          }),
        }),
      );
    });

    it('avisa o painel quando algum template mudou', async () => {
      templates.aplicarEventoDaMeta.mockResolvedValue({
        atualizados: 1,
        mudanca: {
          status: 'REJEITADO',
          motivo: 'Rejeitado pela Meta (INCORRECT_CATEGORY)',
          alerta: true,
        },
      });

      await processor.process(job(rejeicao));

      expect(realtime.broadcastParaClinica).toHaveBeenCalledWith(
        CLINICA_ID,
        'templates:meta',
        expect.objectContaining({
          nome: 'lembrete_consulta',
          status: 'REJEITADO',
          motivo: 'Rejeitado pela Meta (INCORRECT_CATEGORY)',
          alerta: true,
        }),
      );
    });

    it('nao avisa quando nada mudou', async () => {
      templates.aplicarEventoDaMeta.mockResolvedValue({ atualizados: 0 });

      await processor.process(job(rejeicao));

      expect(realtime.broadcastParaClinica).not.toHaveBeenCalled();
    });

    it('falha ao aplicar sobe para o BullMQ tentar de novo, sem gravar', async () => {
      templates.aplicarEventoDaMeta.mockRejectedValue(new Error('banco fora'));

      await expect(processor.process(job(rejeicao))).rejects.toThrow(
        'banco fora',
      );
      expect(webhookEvento.create).not.toHaveBeenCalled();
    });
  });

  it('notificacao avulsa e apenas registrada, sem broadcast', async () => {
    const outro: EventoWebhookSerializado = {
      tipo: 'OUTRO',
      campo: 'account_alerts',
      chaveDedup: 'outro:account_alerts:abc',
      payload: { alerta: 'x' },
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
