import { Queue } from 'bullmq';
import { EventoWebhook } from './payload';
import { jobIdDaChave, WhatsappQueueService } from './whatsapp-queue.service';

const evento: EventoWebhook = {
  tipo: 'MENSAGEM_RECEBIDA',
  chaveDedup: 'msg:wamid.ABC',
  waMessageId: 'wamid.ABC',
  telefone: '5511987654321',
  tipoMensagem: 'TEXTO',
  texto: 'Ola',
  enviadaEm: new Date('2026-08-17T12:00:00.000Z'),
  payload: { mensagem: { id: 'wamid.ABC' } },
};

describe('WhatsappQueueService', () => {
  const queue = { add: jest.fn(), getJob: jest.fn(), getJobCounts: jest.fn() };
  const service = new WhatsappQueueService(queue as unknown as Queue);

  beforeEach(() => {
    jest.resetAllMocks();
    queue.getJob.mockResolvedValue(undefined);
    queue.add.mockResolvedValue({ id: 'msg_wamid.ABC' });
  });

  it('troca os ":" da chave por "_": o BullMQ recusa ":" em id customizado', () => {
    expect(jobIdDaChave('msg:wamid.ABC')).toBe('msg_wamid.ABC');
    expect(jobIdDaChave('status:wamid.X:LIDA')).toBe('status_wamid.X_LIDA');
  });

  it('enfileira com a chave de dedup como id e datas em ISO', async () => {
    const resultado = await service.enfileirarEvento('clinica-1', evento);

    expect(resultado).toEqual({ jobId: 'msg_wamid.ABC', duplicado: false });

    const [, payload, opcoes] = queue.add.mock.calls[0];
    expect(payload.clinicaId).toBe('clinica-1');
    expect(payload.evento.enviadaEm).toBe('2026-08-17T12:00:00.000Z');
    expect(opcoes).toMatchObject({
      jobId: 'msg_wamid.ABC',
      attempts: 5,
      backoff: { type: 'exponential', delay: 2000 },
    });
  });

  it('nao reenfileira evento que ja esta na fila', async () => {
    queue.getJob.mockResolvedValue({ id: 'msg_wamid.ABC' });

    const resultado = await service.enfileirarEvento('clinica-1', evento);

    expect(resultado).toEqual({ jobId: 'msg_wamid.ABC', duplicado: true });
    expect(queue.add).not.toHaveBeenCalled();
  });
});
