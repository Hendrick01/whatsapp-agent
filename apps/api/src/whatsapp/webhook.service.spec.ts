import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { CorpoWebhookMeta } from './payload';
import { WebhookService } from './webhook.service';
import { WhatsappQueueService } from './whatsapp-queue.service';

const PHONE_NUMBER_ID = '109876543210987';
const CLINICA_ID = 'clinica-1';

function corpoComMensagens(quantidade: number): CorpoWebhookMeta {
  return {
    entry: [
      {
        id: 'waba-1',
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: PHONE_NUMBER_ID },
              messages: Array.from({ length: quantidade }, (_, indice) => ({
                id: `wamid.${indice}`,
                from: '5511987654321',
                type: 'text',
                text: { body: `mensagem ${indice}` },
              })),
            },
          },
        ],
      },
    ],
  };
}

describe('WebhookService', () => {
  const clinica = { findUnique: jest.fn(), findMany: jest.fn() };
  const fila = { enfileirarEvento: jest.fn() };

  let service: WebhookService;

  beforeEach(async () => {
    jest.resetAllMocks();
    fila.enfileirarEvento.mockResolvedValue({ jobId: 'x', duplicado: false });

    const moduleRef = await Test.createTestingModule({
      providers: [
        WebhookService,
        { provide: PrismaService, useValue: { clinica } },
        { provide: WhatsappQueueService, useValue: fila },
      ],
    }).compile();

    service = moduleRef.get(WebhookService);
  });

  it('enfileira um job por evento, na clinica do phone_number_id', async () => {
    clinica.findUnique.mockResolvedValue({
      id: CLINICA_ID,
      ativa: true,
      nome: 'Clinica Modelo',
    });

    const resultado = await service.ingerir(corpoComMensagens(2));

    expect(resultado).toEqual({ enfileirados: 2, duplicados: 0, ignorados: 0 });
    expect(clinica.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { metaPhoneNumberId: PHONE_NUMBER_ID },
      }),
    );
    expect(fila.enfileirarEvento).toHaveBeenCalledWith(
      CLINICA_ID,
      expect.objectContaining({ chaveDedup: 'msg:wamid.0' }),
    );
  });

  it('conta separadamente o reenvio que a dedup absorveu', async () => {
    clinica.findUnique.mockResolvedValue({ id: CLINICA_ID, ativa: true, nome: 'C' });
    fila.enfileirarEvento
      .mockResolvedValueOnce({ jobId: 'a', duplicado: false })
      .mockResolvedValueOnce({ jobId: 'b', duplicado: true });

    const resultado = await service.ingerir(corpoComMensagens(2));

    expect(resultado).toEqual({ enfileirados: 1, duplicados: 1, ignorados: 0 });
  });

  it('descarta evento de numero sem clinica cadastrada', async () => {
    clinica.findUnique.mockResolvedValue(null);

    const resultado = await service.ingerir(corpoComMensagens(1));

    expect(resultado).toEqual({ enfileirados: 0, duplicados: 0, ignorados: 1 });
    expect(fila.enfileirarEvento).not.toHaveBeenCalled();
  });

  it('descarta evento de clinica inativa', async () => {
    clinica.findUnique.mockResolvedValue({
      id: CLINICA_ID,
      ativa: false,
      nome: 'Clinica Suspensa',
    });

    const resultado = await service.ingerir(corpoComMensagens(1));

    expect(resultado.ignorados).toBe(1);
    expect(fila.enfileirarEvento).not.toHaveBeenCalled();
  });

  it('descarta evento sem metadata.phone_number_id sem consultar o banco', async () => {
    const resultado = await service.ingerir({
      entry: [
        {
          id: 'waba-1',
          changes: [
            {
              field: 'messages',
              value: {
                messages: [
                  { id: 'wamid.X', from: '5511987654321', type: 'text' },
                ],
              },
            },
          ],
        },
      ],
    });

    expect(resultado.ignorados).toBe(1);
    expect(clinica.findUnique).not.toHaveBeenCalled();
  });

  describe('notificacao da WABA, sem numero (Lote 1)', () => {
    const aprovacao: CorpoWebhookMeta = {
      entry: [
        {
          id: 'waba-1',
          time: 1765000000,
          changes: [
            {
              field: 'message_template_status_update',
              value: {
                event: 'APPROVED',
                message_template_name: 'lembrete_consulta',
                message_template_language: 'pt_BR',
              },
            },
          ],
        },
      ],
    };

    it('vai para cada clinica ativa da WABA, com a clinica na chave', async () => {
      clinica.findMany.mockResolvedValue([
        { id: 'clinica-1' },
        { id: 'clinica-2' },
      ]);

      const resultado = await service.ingerir(aprovacao);

      expect(resultado).toEqual({
        enfileirados: 2,
        duplicados: 0,
        ignorados: 0,
      });
      expect(clinica.findMany).toHaveBeenCalledWith({
        where: { metaWabaId: 'waba-1', ativa: true },
        select: { id: true },
      });
      const chaves = fila.enfileirarEvento.mock.calls.map(
        ([clinicaId, evento]) => [clinicaId, evento.chaveDedup],
      );
      expect(chaves).toEqual([
        ['clinica-1', expect.stringMatching(/^tpl:.*:clinica-1$/)],
        ['clinica-2', expect.stringMatching(/^tpl:.*:clinica-2$/)],
      ]);
      // A clinica nao e resolvida pelo numero, que nao existe neste evento.
      expect(clinica.findUnique).not.toHaveBeenCalled();
    });

    it('WABA sem clinica cadastrada e descartada', async () => {
      clinica.findMany.mockResolvedValue([]);

      const resultado = await service.ingerir(aprovacao);

      expect(resultado).toEqual({
        enfileirados: 0,
        duplicados: 0,
        ignorados: 1,
      });
      expect(fila.enfileirarEvento).not.toHaveBeenCalled();
    });

    it('alerta da conta tambem chega, para auditoria', async () => {
      clinica.findMany.mockResolvedValue([{ id: CLINICA_ID }]);

      const resultado = await service.ingerir({
        entry: [
          {
            id: 'waba-1',
            changes: [{ field: 'account_alerts', value: { alerta: 'x' } }],
          },
        ],
      });

      expect(resultado.enfileirados).toBe(1);
      expect(fila.enfileirarEvento).toHaveBeenCalledWith(
        CLINICA_ID,
        expect.objectContaining({ tipo: 'OUTRO', campo: 'account_alerts' }),
      );
    });

    it('mensagem de paciente nunca e resolvida pela WABA', async () => {
      await service.ingerir({
        entry: [
          {
            id: 'waba-1',
            changes: [
              {
                field: 'messages',
                value: {
                  messages: [
                    { id: 'wamid.X', from: '5511987654321', type: 'text' },
                  ],
                },
              },
            ],
          },
        ],
      });

      // Uma WABA pode ter varios numeros: mandar a mensagem para todas as
      // clinicas dela entregaria o paciente para a clinica errada.
      expect(clinica.findMany).not.toHaveBeenCalled();
    });
  });

  it('corpo sem eventos nao toca banco nem fila', async () => {
    const resultado = await service.ingerir({});

    expect(resultado).toEqual({ enfileirados: 0, duplicados: 0, ignorados: 0 });
    expect(clinica.findUnique).not.toHaveBeenCalled();
    expect(fila.enfileirarEvento).not.toHaveBeenCalled();
  });
});
