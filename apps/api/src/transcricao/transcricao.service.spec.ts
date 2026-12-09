import { ConfigService } from '@nestjs/config';
import { RemetenteMensagem, TipoMensagem } from '@prisma/client';
import { Queue } from 'bullmq';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { TranscricaoPayload } from '../queue/queue.constants';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { RecursosService } from '../recursos/recursos.service';
import { TranscricaoClient } from './transcricao.client';
import { SEM_FALA, TranscricaoService } from './transcricao.service';

const CLINICA = 'clinica-1';
const MENSAGEM = 'mensagem-1';
const RELATIVO = 'clinica-1/2026-12/audio.ogg';

describe('TranscricaoService (Lote 3)', () => {
  const mensagem = { findUnique: jest.fn(), updateMany: jest.fn() };
  const prisma = { paraClinica: jest.fn(() => ({ mensagem })) };
  const cliente = { configurado: true, transcrever: jest.fn() };
  const recursos = { ligado: jest.fn() };
  const realtime = { broadcastParaClinica: jest.fn() };
  const queue = { add: jest.fn() };

  let pasta: string;
  let service: TranscricaoService;

  beforeAll(async () => {
    pasta = await mkdtemp(join(tmpdir(), 'transcricao-'));
    await mkdir(join(pasta, 'clinica-1/2026-12'), { recursive: true });
    await writeFile(join(pasta, RELATIVO), Buffer.from('OggS-falso'));
  });

  afterAll(() => rm(pasta, { recursive: true, force: true }));

  beforeEach(() => {
    jest.resetAllMocks();
    cliente.configurado = true;
    prisma.paraClinica.mockReturnValue({ mensagem });
    recursos.ligado.mockResolvedValue(true);
    mensagem.findUnique.mockResolvedValue({
      conversaId: 'conversa-1',
      tipo: TipoMensagem.AUDIO,
      remetente: RemetenteMensagem.CLIENTE,
      arquivoUrl: RELATIVO,
      arquivoMime: 'audio/ogg',
      transcricao: null,
    });
    mensagem.updateMany.mockResolvedValue({ count: 1 });
    cliente.transcrever.mockResolvedValue(
      '  Oi, queria saber se vocês atendem sábado.  ',
    );

    service = new TranscricaoService(
      prisma as unknown as PrismaService,
      cliente as unknown as TranscricaoClient,
      recursos as unknown as RecursosService,
      realtime as unknown as RealtimeGateway,
      queue as unknown as Queue<TranscricaoPayload>,
      {
        getOrThrow: () => ({ pasta, tamanhoMaximoBytes: 1 }),
      } as unknown as ConfigService,
    );
  });

  describe('aoBaixar', () => {
    it('audio do paciente com a chave ligada vai para a fila', async () => {
      await expect(service.aoBaixar(CLINICA, MENSAGEM)).resolves.toBe(true);

      expect(recursos.ligado).toHaveBeenCalledWith(
        CLINICA,
        'transcricaoDeAudio',
      );
      expect(queue.add).toHaveBeenCalledWith(
        'transcrever',
        { clinicaId: CLINICA, mensagemId: MENSAGEM },
        expect.objectContaining({ jobId: `transcricao_${MENSAGEM}` }),
      );
    });

    it.each<[string, () => void]>([
      ['chave desligada', () => recursos.ligado.mockResolvedValue(false)],
      [
        'sem servidor',
        () => {
          cliente.configurado = false;
        },
      ],
      [
        'foto',
        () =>
          mensagem.findUnique.mockResolvedValue({
            tipo: TipoMensagem.IMAGEM,
            remetente: RemetenteMensagem.CLIENTE,
          }),
      ],
      [
        'audio que a equipe enviou',
        () =>
          mensagem.findUnique.mockResolvedValue({
            tipo: TipoMensagem.AUDIO,
            remetente: RemetenteMensagem.ATENDENTE,
          }),
      ],
    ])('%s: nao enfileira', async (_, preparar) => {
      preparar();

      await expect(service.aoBaixar(CLINICA, MENSAGEM)).resolves.toBe(false);
      expect(queue.add).not.toHaveBeenCalled();
    });

    it('falha ao enfileirar vira log, sem derrubar o worker de midia', async () => {
      queue.add.mockRejectedValue(new Error('redis fora'));

      await expect(service.aoBaixar(CLINICA, MENSAGEM)).resolves.toBe(false);
    });
  });

  describe('transcrever', () => {
    it('le o audio da pasta, grava o texto na mensagem e avisa o painel', async () => {
      await expect(service.transcrever(CLINICA, MENSAGEM)).resolves.toEqual({
        transcrita: true,
      });

      const [audio, mime] = cliente.transcrever.mock.calls[0] as [
        Buffer,
        string,
      ];
      expect(audio.toString()).toBe('OggS-falso');
      expect(mime).toBe('audio/ogg');
      expect(mensagem.updateMany).toHaveBeenCalledWith({
        where: { id: MENSAGEM, transcricao: null },
        data: { transcricao: 'Oi, queria saber se vocês atendem sábado.' },
      });
      expect(realtime.broadcastParaClinica).toHaveBeenCalledWith(
        CLINICA,
        'atendimento:transcricao',
        { conversaId: 'conversa-1', mensagemId: MENSAGEM },
      );
    });

    it('audio sem fala vira um aviso, e nao um texto vazio', async () => {
      cliente.transcrever.mockResolvedValue('   ');

      await service.transcrever(CLINICA, MENSAGEM);

      expect(mensagem.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: { transcricao: SEM_FALA } }),
      );
    });

    it.each<[string, () => void, string]>([
      [
        'chave desligada depois do download',
        () => recursos.ligado.mockResolvedValue(false),
        'Transcrição desligada',
      ],
      [
        'ja transcrita',
        () =>
          mensagem.findUnique.mockResolvedValue({
            tipo: TipoMensagem.AUDIO,
            arquivoUrl: RELATIVO,
            transcricao: 'antes',
          }),
        'Já transcrita',
      ],
      [
        'anonimizada no meio do caminho',
        () =>
          mensagem.findUnique.mockResolvedValue({
            tipo: TipoMensagem.AUDIO,
            arquivoUrl: null,
            transcricao: null,
          }),
        'Arquivo não disponível',
      ],
      [
        'caminho fora da pasta de midia',
        () =>
          mensagem.findUnique.mockResolvedValue({
            tipo: TipoMensagem.AUDIO,
            arquivoUrl: '../../etc/passwd',
            transcricao: null,
          }),
        'Arquivo não disponível',
      ],
    ])('%s: nao chama o servidor', async (_, preparar, motivo) => {
      preparar();

      await expect(service.transcrever(CLINICA, MENSAGEM)).resolves.toEqual({
        transcrita: false,
        motivo,
      });
      expect(cliente.transcrever).not.toHaveBeenCalled();
    });

    it('dois jobs juntos: o segundo nao grava nem avisa', async () => {
      mensagem.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.transcrever(CLINICA, MENSAGEM)).resolves.toEqual({
        transcrita: false,
        motivo: 'Já transcrita',
      });
      expect(realtime.broadcastParaClinica).not.toHaveBeenCalled();
    });

    it('erro do servidor sobe, para a fila tentar de novo', async () => {
      cliente.transcrever.mockRejectedValue(new Error('503'));

      await expect(service.transcrever(CLINICA, MENSAGEM)).rejects.toThrow(
        '503',
      );
      expect(mensagem.updateMany).not.toHaveBeenCalled();
    });
  });
});
