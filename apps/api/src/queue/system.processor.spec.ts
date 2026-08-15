import { Job } from 'bullmq';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { SystemProcessor } from './system.processor';
import { SystemPingPayload } from './queue.constants';

describe('SystemProcessor', () => {
  it('processa o ping e avisa os clientes conectados via socket', async () => {
    const realtime = { broadcast: jest.fn() } as unknown as RealtimeGateway;
    const processor = new SystemProcessor(realtime);

    const job = {
      id: '42',
      name: 'ping',
      data: { origem: 'teste', enviadoEm: '2026-08-15T12:00:00.000Z' },
    } as Job<SystemPingPayload>;

    const resultado = await processor.process(job);

    expect(resultado.processadoEm).toBeDefined();
    expect(realtime.broadcast).toHaveBeenCalledWith(
      'system:queue-processed',
      expect.objectContaining({ jobId: '42', origem: 'teste' }),
    );
  });
});
