import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Prisma, StatusEntrega, TipoMensagem } from '@prisma/client';
import { Job, JobsOptions } from 'bullmq';
import { EntradaService } from '../atendimento/entrada.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  WHATSAPP_QUEUE,
  WhatsappEventoPayload,
} from '../queue/queue.constants';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { TemplatesService } from '../templates/templates.service';
import { assinarPayload, HEADER_ASSINATURA } from './assinatura';
import { parserDoWebhook, ROTA_WEBHOOK } from './corpo-webhook';
import { EventoWebhookSerializado } from './payload';
import { WebhookController } from './webhook.controller';
import { WebhookService } from './webhook.service';
import { WhatsappQueueService } from './whatsapp-queue.service';
import { WhatsappProcessor } from './whatsapp.processor';

/**
 * Bateria de carga e falha do webhook (Lote 2, item 16 do comparativo com o
 * guia).
 *
 * Do lado HTTP, tudo e de verdade: parser do corpo, assinatura, controller,
 * servico e enfileiramento. So o banco e o Redis sao de mentira, e a fila de
 * mentira se comporta como o BullMQ no que importa aqui: id repetido nao cria
 * job novo. Do lado do worker, o processador roda contra um banco em memoria
 * que respeita os filtros das escritas e pode "cair".
 */

const SEGREDO = 'segredo-da-bateria';
const NUMERO = '109876543210987';
const TELEFONE = '5511987654321';

function erroDeBancoForaDoAr(): Error {
  return new Prisma.PrismaClientInitializationError(
    "Can't reach database server at `postgres:5432`",
    '6.19.3',
  );
}

/** Fila com a semantica do BullMQ que o webhook usa. */
class FilaFalsa {
  readonly jobs = new Map<
    string,
    { data: WhatsappEventoPayload; opts: JobsOptions }
  >();
  foraDoAr = false;

  async getJob(id: string): Promise<unknown> {
    await new Promise((pronto) => setImmediate(pronto));
    return this.jobs.get(id);
  }

  async add(
    _nome: string,
    data: WhatsappEventoPayload,
    opts: JobsOptions,
  ): Promise<unknown> {
    await new Promise((pronto) => setImmediate(pronto));

    if (this.foraDoAr) {
      throw new Error('Connection is closed.');
    }

    // Como no BullMQ: com id ja existente, o job nao e criado de novo.
    if (opts.jobId && !this.jobs.has(opts.jobId)) {
      this.jobs.set(opts.jobId, { data, opts });
    }

    return { id: opts.jobId };
  }
}

function envelope(valor: Record<string, unknown>): Record<string, unknown> {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '111111111111111',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '551140028922',
                phone_number_id: NUMERO,
              },
              ...valor,
            },
          },
        ],
      },
    ],
  };
}

function mensagens(...ids: string[]): Record<string, unknown> {
  return envelope({
    contacts: [{ wa_id: TELEFONE, profile: { name: 'Paciente' } }],
    messages: ids.map((id) => ({
      from: TELEFONE,
      id,
      timestamp: '1786000000',
      type: 'text',
      text: { body: `Mensagem ${id}` },
    })),
  });
}

describe('Webhook sob carga e falha (Lote 2)', () => {
  let app: INestApplication;
  let base: string;
  const fila = new FilaFalsa();
  const prisma = {
    clinica: { findUnique: jest.fn(), findMany: jest.fn() },
  };

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      controllers: [WebhookController],
      providers: [
        WebhookService,
        WhatsappQueueService,
        { provide: getQueueToken(WHATSAPP_QUEUE), useValue: fila },
        { provide: PrismaService, useValue: prisma },
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: () => ({ appSecret: SEGREDO, verifyToken: 'v' }),
          },
        },
      ],
    }).compile();

    // Mesma montagem do `main.ts`.
    app = modulo.createNestApplication<NestExpressApplication>({
      rawBody: true,
      logger: false,
    });
    app.setGlobalPrefix('api');
    app.use(ROTA_WEBHOOK, parserDoWebhook());
    await app.listen(0, '127.0.0.1');

    base = (await app.getUrl()).replace('[::1]', '127.0.0.1');
  });

  afterAll(() => app.close());

  beforeEach(() => {
    fila.jobs.clear();
    fila.foraDoAr = false;
    prisma.clinica.findUnique.mockReset();
    prisma.clinica.findUnique.mockResolvedValue({
      id: 'clinica-1',
      ativa: true,
      nome: 'Clinica',
    });
  });

  const postar = (corpo: unknown, assinatura?: string) => {
    const texto = JSON.stringify(corpo);

    return fetch(`${base}${ROTA_WEBHOOK}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [HEADER_ASSINATURA]: assinatura ?? assinarPayload(texto, SEGREDO),
      },
      body: texto,
    });
  };

  it('rampa de conexoes: ondas de 10, 50, 100 e 200 POSTs simultaneos', async () => {
    let enviados = 0;

    for (const onda of [10, 50, 100, 200]) {
      const respostas = await Promise.all(
        Array.from({ length: onda }, (_, i) =>
          postar(mensagens(`wamid.RAMPA-${onda}-${i}`)),
        ),
      );

      expect(respostas.map((r) => r.status)).toEqual(Array(onda).fill(200));
      enviados += onda;
      expect(fila.jobs.size).toBe(enviados);
    }
  }, 60_000);

  it('a mesma entrega repetida 25 vezes ao mesmo tempo vira um job so', async () => {
    const corpo = mensagens('wamid.REPETIDA');

    const respostas = await Promise.all(
      Array.from({ length: 25 }, () => postar(corpo)),
    );
    const resultados = (await Promise.all(respostas.map((r) => r.json()))) as {
      enfileirados: number;
      duplicados: number;
    }[];

    expect(respostas.every((r) => r.status === 200)).toBe(true);
    expect(fila.jobs.size).toBe(1);
    // A contagem da resposta e so para o log: na corrida, mais de uma
    // requisicao pode achar que enfileirou. O que importa e o job unico.
    expect(
      resultados.reduce((soma, r) => soma + r.enfileirados + r.duplicados, 0),
    ).toBe(25);
  });

  it('lote grande da Meta: 400 mensagens num POST de ~2 MB entram todas', async () => {
    const corpo = envelope({
      contacts: [{ wa_id: TELEFONE, profile: { name: 'Paciente' } }],
      messages: Array.from({ length: 400 }, (_, i) => ({
        from: TELEFONE,
        id: `wamid.LOTE-${i}`,
        timestamp: '1786000000',
        type: 'text',
        text: { body: 'x'.repeat(5000) },
      })),
    });

    expect(Buffer.byteLength(JSON.stringify(corpo))).toBeGreaterThan(2_000_000);

    const resposta = await postar(corpo);

    expect(resposta.status).toBe(200);
    expect(await resposta.json()).toMatchObject({ enfileirados: 400 });
    expect(fila.jobs.size).toBe(400);
  });

  it('assinatura errada no meio da rajada: 401 para ela, e nada dela entra', async () => {
    const respostas = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        postar(
          mensagens(`wamid.MISTO-${i}`),
          i % 2 === 0 ? undefined : `sha256=${'0'.repeat(64)}`,
        ),
      ),
    );

    expect(respostas.filter((r) => r.status === 200)).toHaveLength(50);
    expect(respostas.filter((r) => r.status === 401)).toHaveLength(50);
    expect(
      [...fila.jobs.keys()].every((id) => /MISTO-\d*[02468]$/.test(id)),
    ).toBe(true);
  });

  describe('Postgres fora do ar por alguns segundos', () => {
    it('responde 500 (e nao 200) para a Meta reenviar, e o reenvio entra uma vez', async () => {
      const corpo = mensagens('wamid.QUEDA-1');
      prisma.clinica.findUnique.mockRejectedValue(erroDeBancoForaDoAr());

      const duranteAQueda = await postar(corpo);

      // 200 aqui perderia a mensagem: a Meta so reenvia o que nao teve 200.
      expect(duranteAQueda.status).toBe(500);
      expect(fila.jobs.size).toBe(0);

      prisma.clinica.findUnique.mockResolvedValue({
        id: 'clinica-1',
        ativa: true,
        nome: 'Clinica',
      });

      const reenvios = await Promise.all([postar(corpo), postar(corpo)]);

      expect(reenvios.map((r) => r.status)).toEqual([200, 200]);
      expect(fila.jobs.size).toBe(1);
    });

    it('queda no meio de um lote: o reenvio completa sem repetir o que ja entrou', async () => {
      const corpo = mensagens('wamid.MEIO-1', 'wamid.MEIO-2', 'wamid.MEIO-3');
      const clinica = { id: 'clinica-1', ativa: true, nome: 'Clinica' };
      prisma.clinica.findUnique
        .mockResolvedValueOnce(clinica)
        .mockRejectedValueOnce(erroDeBancoForaDoAr());

      expect((await postar(corpo)).status).toBe(500);
      expect([...fila.jobs.keys()]).toEqual(['msg_wamid.MEIO-1']);

      const reenvio = await postar(corpo);

      expect(reenvio.status).toBe(200);
      expect(await reenvio.json()).toMatchObject({
        enfileirados: 2,
        duplicados: 1,
      });
      expect(fila.jobs.size).toBe(3);
    });

    it('Redis fora do ar tambem vira 500, e nao 200 com a mensagem perdida', async () => {
      fila.foraDoAr = true;

      expect((await postar(mensagens('wamid.REDIS-1'))).status).toBe(500);
    });

    it('o job aguenta pelo menos 30 s de banco fora do ar antes de desistir', async () => {
      await postar(mensagens('wamid.TENTATIVAS'));

      const { opts } = [...fila.jobs.values()][0];
      const tentativas = opts.attempts ?? 1;
      const backoff = opts.backoff as { type: string; delay: number };
      let espera = 0;

      for (let i = 0; i < tentativas - 1; i += 1) {
        espera += backoff.delay * 2 ** i;
      }

      expect(backoff.type).toBe('exponential');
      expect(espera).toBeGreaterThanOrEqual(30_000);
    });
  });
});

/**
 * Banco em memoria para o processador: so o que ele usa, com os filtros das
 * escritas respeitados de verdade (e o filtro que impede o status de
 * regredir), a unique da chave de dedup e um interruptor de queda.
 */
class BancoEmMemoria {
  foraDoAr = false;
  readonly eventos = new Map<
    string,
    { id: string; chaveDedup: string; processadoEm: Date | null; erro?: string }
  >();
  readonly mensagens = new Map<string, { statusEntrega: StatusEntrega }>();

  private conferir(): void {
    if (this.foraDoAr) throw erroDeBancoForaDoAr();
  }

  readonly cliente = {
    webhookEvento: {
      findUnique: async ({ where }: { where: { chaveDedup: string } }) => {
        this.conferir();
        return this.eventos.get(where.chaveDedup) ?? null;
      },
      create: async ({
        data,
      }: {
        data: { chaveDedup: string; processadoEm: Date | null };
      }) => {
        this.conferir();

        if (this.eventos.has(data.chaveDedup)) {
          throw new Prisma.PrismaClientKnownRequestError('unique', {
            code: 'P2002',
            clientVersion: '6',
          });
        }

        const registro = {
          id: `evento-${this.eventos.size + 1}`,
          chaveDedup: data.chaveDedup,
          processadoEm: data.processadoEm,
        };
        this.eventos.set(data.chaveDedup, registro);
        return { id: registro.id };
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: { erro?: string; processadoEm?: Date };
      }) => {
        this.conferir();
        const registro = [...this.eventos.values()].find(
          (e) => e.id === where.id,
        );
        Object.assign(registro ?? {}, data);
        return registro;
      },
    },
    mensagem: {
      updateMany: async ({
        where,
        data,
      }: {
        where: {
          waMessageId: string;
          statusEntrega?: { in: StatusEntrega[] };
        };
        data: { statusEntrega?: StatusEntrega };
      }) => {
        this.conferir();
        const mensagem = this.mensagens.get(where.waMessageId);

        if (
          !mensagem ||
          !data.statusEntrega ||
          (where.statusEntrega &&
            !where.statusEntrega.in.includes(mensagem.statusEntrega))
        ) {
          return { count: 0 };
        }

        mensagem.statusEntrega = data.statusEntrega;
        return { count: 1 };
      },
    },
  };
}

function permutacoes<T>(lista: T[]): T[][] {
  if (lista.length <= 1) return [lista];

  return lista.flatMap((item, i) =>
    permutacoes([...lista.slice(0, i), ...lista.slice(i + 1)]).map((resto) => [
      item,
      ...resto,
    ]),
  );
}

describe('Worker do webhook sob desordem e queda (Lote 2)', () => {
  let banco: BancoEmMemoria;
  let processor: WhatsappProcessor;
  const entrada = { processarMensagem: jest.fn() };

  beforeEach(() => {
    banco = new BancoEmMemoria();
    entrada.processarMensagem.mockReset();
    processor = new WhatsappProcessor(
      { paraClinica: () => banco.cliente } as unknown as PrismaService,
      { broadcastParaClinica: jest.fn() } as unknown as RealtimeGateway,
      entrada as unknown as EntradaService,
      {} as TemplatesService,
    );
  });

  const job = (evento: EventoWebhookSerializado) =>
    ({
      id: evento.chaveDedup,
      name: 'evento',
      data: {
        clinicaId: 'clinica-1',
        evento,
        recebidoEm: '2026-08-17T12:00:01.000Z',
      },
    }) as Job<WhatsappEventoPayload>;

  const status = (s: StatusEntrega): EventoWebhookSerializado => ({
    tipo: 'STATUS_MENSAGEM',
    chaveDedup: `status:wamid.SAIU:${s}`,
    waMessageId: 'wamid.SAIU',
    telefone: TELEFONE,
    status: s,
    ocorridoEm: '2026-08-17T12:00:00.000Z',
    payload: {},
  });

  const ida = [
    StatusEntrega.ENVIADA,
    StatusEntrega.ENTREGUE,
    StatusEntrega.LIDA,
  ];

  it.each(permutacoes(ida).map((ordem) => [ordem.join(' > '), ordem]))(
    'status na ordem %s termina LIDA',
    async (_, ordem) => {
      banco.mensagens.set('wamid.SAIU', {
        statusEntrega: StatusEntrega.PENDENTE,
      });

      for (const s of ordem as StatusEntrega[]) {
        await processor.process(job(status(s)));
      }

      expect(banco.mensagens.get('wamid.SAIU')?.statusEntrega).toBe(
        StatusEntrega.LIDA,
      );
    },
  );

  it('com falha em qualquer posicao das 24 ordens (e cada status chegando duas vezes), termina FALHOU', async () => {
    for (const ordem of permutacoes([...ida, StatusEntrega.FALHOU])) {
      banco = new BancoEmMemoria();
      processor = new WhatsappProcessor(
        { paraClinica: () => banco.cliente } as unknown as PrismaService,
        { broadcastParaClinica: jest.fn() } as unknown as RealtimeGateway,
        entrada as unknown as EntradaService,
        {} as TemplatesService,
      );
      banco.mensagens.set('wamid.SAIU', {
        statusEntrega: StatusEntrega.PENDENTE,
      });

      for (const s of [...ordem, ...ordem]) {
        await processor.process(job(status(s)));
      }

      expect(banco.mensagens.get('wamid.SAIU')?.statusEntrega).toBe(
        StatusEntrega.FALHOU,
      );
    }
  });

  it('banco cai no meio da identificacao: as tentativas seguintes do BullMQ retomam', async () => {
    const recebida: EventoWebhookSerializado = {
      tipo: 'MENSAGEM_RECEBIDA',
      chaveDedup: 'msg:wamid.QUEDA',
      waMessageId: 'wamid.QUEDA',
      telefone: TELEFONE,
      nomePerfil: 'Paciente',
      tipoMensagem: TipoMensagem.TEXTO,
      texto: 'Oi',
      enviadaEm: '2026-08-17T12:00:00.000Z',
      payload: {},
    };
    let identificadas = 0;
    let caiu = false;

    entrada.processarMensagem.mockImplementation(
      async (_clinica: string, _evento: unknown, eventoId: string) => {
        // O banco cai logo depois de o evento ser gravado.
        if (!caiu) {
          caiu = true;
          banco.foraDoAr = true;
        }

        if (banco.foraDoAr) {
          throw erroDeBancoForaDoAr();
        }

        identificadas += 1;
        await banco.cliente.webhookEvento.update({
          where: { id: eventoId },
          data: { processadoEm: new Date() },
        });
        return {
          identificacao: { conversaId: 'conversa-1', duplicada: false },
        };
      },
    );

    // Tentativa 1: grava o evento e cai na identificacao.
    await expect(processor.process(job(recebida))).rejects.toThrow();
    expect(banco.eventos.get('msg:wamid.QUEDA')?.processadoEm).toBeNull();

    // Tentativa 2: banco ainda fora do ar.
    await expect(processor.process(job(recebida))).rejects.toThrow();

    // Tentativa 3: banco de volta.
    banco.foraDoAr = false;
    const resultado = await processor.process(job(recebida));

    expect(resultado).toMatchObject({
      retomado: true,
      conversaId: 'conversa-1',
    });
    expect(identificadas).toBe(1);
    expect(banco.eventos.get('msg:wamid.QUEDA')?.processadoEm).toBeInstanceOf(
      Date,
    );

    // Reentrega da Meta depois disso e duplicata de verdade.
    expect(await processor.process(job(recebida))).toMatchObject({
      duplicado: true,
    });
    expect(identificadas).toBe(1);
  });
});
