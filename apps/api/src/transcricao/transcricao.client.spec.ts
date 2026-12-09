import { ConfigService } from '@nestjs/config';
import { TranscricaoConfig } from '../config/configuration';
import { ErroDaTranscricao, TranscricaoClient } from './transcricao.client';

const CONFIG: TranscricaoConfig = {
  url: 'http://10.8.0.2:8001/v1/audio/transcriptions',
  modelo: 'whisper-1',
  chave: 'segredo',
  tempoLimiteMs: 60000,
};

const cliente = (parcial: Partial<TranscricaoConfig> = {}) =>
  new TranscricaoClient({
    getOrThrow: () => ({ ...CONFIG, ...parcial }),
  } as unknown as ConfigService);

describe('TranscricaoClient (Lote 3)', () => {
  let buscar: jest.SpyInstance;

  beforeEach(() => {
    buscar = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => buscar.mockRestore());

  it('manda o audio em multipart, no formato do OpenAI, e devolve o texto', async () => {
    buscar.mockResolvedValue(
      new Response(JSON.stringify({ text: 'Bom dia' }), { status: 200 }),
    );

    await expect(
      cliente().transcrever(Buffer.from('OggS'), 'audio/ogg'),
    ).resolves.toBe('Bom dia');

    const [url, init] = buscar.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(CONFIG.url);
    expect(init.headers).toEqual({ Authorization: 'Bearer segredo' });

    const corpo = init.body as FormData;
    const arquivo = corpo.get('file') as File;
    expect(arquivo.name).toBe('audio.ogg');
    expect(arquivo.type).toBe('audio/ogg');
    expect(Buffer.from(await arquivo.arrayBuffer()).toString()).toBe('OggS');
    expect(corpo.get('model')).toBe('whisper-1');
    expect(corpo.get('language')).toBe('pt');
    expect(corpo.get('response_format')).toBe('json');
  });

  it('servidor proprio sem chave nem modelo: nao manda nenhum dos dois', async () => {
    buscar.mockResolvedValue(
      new Response(JSON.stringify({ text: '' }), { status: 200 }),
    );

    await cliente({ chave: '', modelo: '' }).transcrever(
      Buffer.from('x'),
      'audio/ogg',
    );

    const init = buscar.mock.calls[0][1] as RequestInit;
    expect(init.headers).toEqual({});
    expect((init.body as FormData).has('model')).toBe(false);
  });

  it.each([
    [
      'tempo esgotado',
      () =>
        Promise.reject(
          Object.assign(new Error('timeout'), { name: 'TimeoutError' }),
        ),
      'A transcrição não respondeu em 60 s',
    ],
    [
      'erro HTTP',
      () => Promise.resolve(new Response('{}', { status: 500 })),
      'A transcrição respondeu 500',
    ],
    [
      'sem texto',
      () => Promise.resolve(new Response('{}', { status: 200 })),
      'A transcrição respondeu sem texto',
    ],
  ])('%s vira ErroDaTranscricao', async (_, falha, mensagem) => {
    buscar.mockImplementation(falha);

    const erro = await cliente()
      .transcrever(Buffer.from('x'), 'audio/ogg')
      .catch((e: unknown) => e);

    expect(erro).toBeInstanceOf(ErroDaTranscricao);
    expect((erro as Error).message).toBe(mensagem);
  });

  it('sem TRANSCRICAO_URL, nem tenta', async () => {
    const semUrl = cliente({ url: '' });

    expect(semUrl.configurado).toBe(false);
    await expect(
      semUrl.transcrever(Buffer.from('x'), 'audio/ogg'),
    ).rejects.toBeInstanceOf(ErroDaTranscricao);
    expect(buscar).not.toHaveBeenCalled();
  });
});
