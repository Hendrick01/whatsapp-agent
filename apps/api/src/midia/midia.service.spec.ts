import {
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { MetaApiClient } from '../whatsapp/meta-api.client';
import { MidiaService } from './midia.service';

const CLINICA = 'clinica-1';

describe('MidiaService (Fase 15)', () => {
  let pasta: string;

  const mensagem = {
    findUnique: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
  };
  const conversa = { count: jest.fn() };
  const prisma = { paraClinica: () => ({ mensagem, conversa }) };
  const meta = { baixarMidia: jest.fn() };

  const criar = (tamanhoMaximoMb = 25) =>
    new MidiaService(
      prisma as unknown as PrismaService,
      meta as unknown as MetaApiClient,
      {
        getOrThrow: () => ({
          pasta,
          tamanhoMaximoBytes: tamanhoMaximoMb * 1024 * 1024,
        }),
      } as unknown as ConfigService,
    );

  beforeEach(async () => {
    jest.clearAllMocks();
    pasta = await mkdtemp(join(tmpdir(), 'midia-teste-'));
    mensagem.update.mockResolvedValue({});
    meta.baixarMidia.mockResolvedValue({
      conteudo: Buffer.from('conteudo do arquivo'),
      mime: 'image/jpeg',
      simulada: false,
    });
  });

  afterEach(async () => {
    await rm(pasta, { recursive: true, force: true });
  });

  describe('baixarEArmazenar', () => {
    it('grava o arquivo e aponta a mensagem para ele', async () => {
      mensagem.findUnique.mockResolvedValue({
        id: 'm1',
        arquivoId: 'media-1',
        arquivoUrl: null,
        arquivoMime: 'image/jpeg',
      });

      const resultado = await criar().baixarEArmazenar(CLINICA, 'm1');

      // Baixa com o token da empresa dona da mensagem.
      expect(meta.baixarMidia).toHaveBeenCalledWith(CLINICA, expect.any(String));
      expect(resultado.baixada).toBe(true);

      const dados = mensagem.update.mock.calls[0][0].data as {
        arquivoUrl: string;
      };
      // Caminho relativo: mudar MIDIA_DIR nao pode invalidar o que ja chegou.
      expect(dados.arquivoUrl.startsWith('/')).toBe(false);
      expect(dados.arquivoUrl.startsWith(`${CLINICA}/`)).toBe(true);
      await expect(readFile(join(pasta, dados.arquivoUrl), 'utf8')).resolves.toBe(
        'conteudo do arquivo',
      );
    });

    it('prefere o mime que a Meta devolveu ao declarado pelo aparelho', async () => {
      mensagem.findUnique.mockResolvedValue({
        id: 'm1',
        arquivoId: 'media-1',
        arquivoUrl: null,
        arquivoMime: 'application/octet-stream',
      });
      meta.baixarMidia.mockResolvedValue({
        conteudo: Buffer.from('x'),
        mime: 'image/png',
        simulada: false,
      });

      await criar().baixarEArmazenar(CLINICA, 'm1');

      expect(mensagem.update.mock.calls[0][0].data.arquivoMime).toBe('image/png');
    });

    it('download simulado nao apaga o mime que o webhook declarou', async () => {
      // Sem META_ACCESS_TOKEN o "arquivo" e um texto de mentira, e o mime dele
      // e do placeholder, nao da midia do paciente. Deixa-lo vencer trocaria
      // uma foto por `text/plain` no historico durante todo o desenvolvimento.
      mensagem.findUnique.mockResolvedValue({
        id: 'm1',
        arquivoId: 'media-1',
        arquivoUrl: null,
        arquivoMime: 'image/jpeg',
      });
      meta.baixarMidia.mockResolvedValue({
        conteudo: Buffer.from('conteudo simulado'),
        mime: 'text/plain',
        simulada: true,
      });

      await criar().baixarEArmazenar(CLINICA, 'm1');

      expect(mensagem.update.mock.calls[0][0].data.arquivoMime).toBe('image/jpeg');
    });

    it('download simulado sem mime no webhook cai no do placeholder', async () => {
      mensagem.findUnique.mockResolvedValue({
        id: 'm1',
        arquivoId: 'media-1',
        arquivoUrl: null,
        arquivoMime: null,
      });
      meta.baixarMidia.mockResolvedValue({
        conteudo: Buffer.from('conteudo simulado'),
        mime: 'text/plain',
        simulada: true,
      });

      await criar().baixarEArmazenar(CLINICA, 'm1');

      expect(mensagem.update.mock.calls[0][0].data.arquivoMime).toBe('text/plain');
    });

    it('nao baixa de novo o que ja esta no disco', async () => {
      // A fila repete; repetir o download gastaria banda e trocaria o arquivo.
      mensagem.findUnique.mockResolvedValue({
        id: 'm1',
        arquivoId: 'media-1',
        arquivoUrl: 'clinica-1/2026-08/ja-existe.jpg',
        arquivoMime: 'image/jpeg',
      });

      const resultado = await criar().baixarEArmazenar(CLINICA, 'm1');

      expect(resultado.baixada).toBe(false);
      expect(meta.baixarMidia).not.toHaveBeenCalled();
    });

    it('ignora mensagem sem midia', async () => {
      mensagem.findUnique.mockResolvedValue({
        id: 'm1',
        arquivoId: null,
        arquivoUrl: null,
        arquivoMime: null,
      });

      await expect(criar().baixarEArmazenar(CLINICA, 'm1')).resolves.toEqual({
        baixada: false,
        motivo: 'mensagem sem midia',
      });
    });

    it('recusa tipo fora da lista', async () => {
      mensagem.findUnique.mockResolvedValue({
        id: 'm1',
        arquivoId: 'media-1',
        arquivoUrl: null,
        arquivoMime: null,
      });
      meta.baixarMidia.mockResolvedValue({
        conteudo: Buffer.from('<script>'),
        mime: 'text/html',
        simulada: false,
      });

      await expect(criar().baixarEArmazenar(CLINICA, 'm1')).rejects.toThrow(
        UnsupportedMediaTypeException,
      );
      expect(mensagem.update).not.toHaveBeenCalled();
    });

    it('recusa arquivo acima do limite', async () => {
      mensagem.findUnique.mockResolvedValue({
        id: 'm1',
        arquivoId: 'media-1',
        arquivoUrl: null,
        arquivoMime: 'video/mp4',
      });
      meta.baixarMidia.mockResolvedValue({
        conteudo: Buffer.alloc(2 * 1024 * 1024),
        mime: 'video/mp4',
        simulada: false,
      });

      await expect(criar(1).baixarEArmazenar(CLINICA, 'm1')).rejects.toThrow(
        PayloadTooLargeException,
      );
    });
  });

  describe('arquivo enviado pelo atendente (Lote 2)', () => {
    it('grava na pasta da clinica e devolve o caminho relativo', async () => {
      const relativo = await criar().armazenarEnviada(
        CLINICA,
        Buffer.from('%PDF-1.7'),
        'application/pdf',
      );

      expect(relativo).toMatch(/^clinica-1\/\d{4}-\d{2}\/[0-9a-f-]+\.pdf$/);
      await expect(readFile(join(pasta, relativo), 'utf8')).resolves.toBe(
        '%PDF-1.7',
      );
    });

    it('descartar apaga o arquivo, e ignora caminho fora da pasta', async () => {
      const servico = criar();
      const relativo = await servico.armazenarEnviada(
        CLINICA,
        Buffer.from('x'),
        'text/plain',
      );

      await servico.descartarEnviada(relativo);
      await expect(readFile(join(pasta, relativo))).rejects.toThrow();
      await expect(
        servico.descartarEnviada('../../etc/passwd'),
      ).resolves.toBeUndefined();
    });
  });

  describe('abrir', () => {
    it('devolve caminho, tipo e nome para entrega', async () => {
      mensagem.findUnique.mockResolvedValue({
        id: 'm1',
        arquivoUrl: 'clinica-1/2026-08/a.pdf',
        arquivoMime: 'application/pdf',
        arquivoNome: 'exame.pdf',
      });

      const arquivo = await criar().abrir(CLINICA, 'm1');

      expect(arquivo.caminho).toBe(join(pasta, 'clinica-1/2026-08/a.pdf'));
      expect(arquivo.mime).toBe('application/pdf');
      expect(arquivo.nome).toBe('exame.pdf');
    });

    it('mensagem sem arquivo responde 404, e nao um caminho vazio', async () => {
      mensagem.findUnique.mockResolvedValue({
        id: 'm1',
        arquivoUrl: null,
        arquivoMime: null,
        arquivoNome: null,
      });

      await expect(criar().abrir(CLINICA, 'm1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('arquivo de conversa de outra unidade da o mesmo 404 (Lote 5)', async () => {
      const soSul = { OR: [{ unidadeId: null }, { unidadeId: { in: ['sul'] } }] };
      mensagem.findUnique.mockResolvedValue({
        id: 'm1',
        conversaId: 'conv-norte',
        arquivoUrl: 'clinica-1/2026-08/a.pdf',
        arquivoMime: 'application/pdf',
        arquivoNome: 'exame.pdf',
      });
      conversa.count.mockResolvedValue(0);

      await expect(criar().abrir(CLINICA, 'm1', soSul)).rejects.toThrow(
        NotFoundException,
      );
      expect(conversa.count).toHaveBeenCalledWith({
        where: { id: 'conv-norte', AND: [soSul] },
      });

      conversa.count.mockResolvedValue(1);
      await expect(criar().abrir(CLINICA, 'm1', soSul)).resolves.toMatchObject({
        nome: 'exame.pdf',
      });
    });

    it('recusa caminho que aponta para fora da pasta', async () => {
      // Segunda barreira: o valor e gerado por nos, mas banco adulterado nao
      // pode virar leitura de arquivo do sistema.
      mensagem.findUnique.mockResolvedValue({
        id: 'm1',
        arquivoUrl: '../../etc/passwd',
        arquivoMime: 'text/plain',
        arquivoNome: 'passwd',
      });

      await expect(criar().abrir(CLINICA, 'm1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('apagarDoCliente (ETP15)', () => {
    it('apaga os arquivos do cliente do disco', async () => {
      const relativo = 'clinica-1/2026-08/a.jpg';
      await mkdir(dirname(join(pasta, relativo)), { recursive: true });
      await writeFile(join(pasta, relativo), 'foto');
      mensagem.findMany.mockResolvedValue([{ id: 'm1', arquivoUrl: relativo }]);

      const apagados = await criar().apagarDoCliente(CLINICA, 'cliente-1');

      expect(apagados).toBe(1);
      await expect(readFile(join(pasta, relativo))).rejects.toThrow();
    });

    it('arquivo que ja sumiu nao quebra a anonimizacao', async () => {
      mensagem.findMany.mockResolvedValue([
        { id: 'm1', arquivoUrl: 'clinica-1/2026-08/nao-existe.jpg' },
      ]);

      await expect(
        criar().apagarDoCliente(CLINICA, 'cliente-1'),
      ).resolves.toBe(1);
    });

    it('nao sai da pasta de midia nem para apagar', async () => {
      mensagem.findMany.mockResolvedValue([
        { id: 'm1', arquivoUrl: '../../algo-importante' },
      ]);

      await expect(
        criar().apagarDoCliente(CLINICA, 'cliente-1'),
      ).resolves.toBe(0);
    });
  });

  describe('arquivos para a exportacao do titular (Lote 11)', () => {
    it('devolve o caminho so do arquivo que existe dentro da pasta', async () => {
      const relativo = 'clinica-1/2026-11/existe.jpg';
      await mkdir(dirname(join(pasta, relativo)), { recursive: true });
      await writeFile(join(pasta, relativo), 'x');

      const servico = criar();

      expect(servico.caminhoNoDisco(relativo)).toBe(join(pasta, relativo));
      expect(servico.caminhoNoDisco('clinica-1/2026-11/sumiu.jpg')).toBeNull();
      expect(servico.caminhoNoDisco('../../etc/passwd')).toBeNull();
      expect(servico.caminhoNoDisco(null)).toBeNull();
    });

    it('usa o mesmo nome do download', () => {
      expect(
        criar().nomeDoArquivo({
          id: 'abcdef123456',
          arquivoNome: null,
          arquivoMime: 'image/jpeg',
        }),
      ).toBe('arquivo-abcdef12.jpg');
    });
  });
});
