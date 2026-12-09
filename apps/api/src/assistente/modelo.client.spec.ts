import { ConfigService } from '@nestjs/config';
import { IaConfig } from '../config/configuration';
import { ErroDoModelo, ModeloClient } from './modelo.client';

const IA: IaConfig = {
  url: 'http://10.8.0.2:8000/v1/chat/completions',
  modelo: 'qwen2.5-7b-instruct',
  chave: 'segredo',
  tempoLimiteMs: 20000,
};

const cliente = (ia: Partial<IaConfig> = {}) =>
  new ModeloClient({
    getOrThrow: () => ({ ...IA, ...ia }),
  } as unknown as ConfigService);

const respostaJson = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('ModeloClient (Lote 3)', () => {
  let buscar: jest.SpyInstance;

  beforeEach(() => {
    buscar = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => buscar.mockRestore());

  it('faz o POST no formato de chat do OpenAI e devolve o texto', async () => {
    buscar.mockResolvedValue(
      respostaJson({
        choices: [{ message: { content: '{"resposta":"Oi"}' } }],
      }),
    );

    await expect(
      cliente().conversar([{ role: 'user', content: 'Qual o endereço?' }]),
    ).resolves.toBe('{"resposta":"Oi"}');

    const [url, init] = buscar.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(IA.url);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer segredo',
    });
    expect(JSON.parse(init.body as string)).toEqual({
      model: 'qwen2.5-7b-instruct',
      messages: [{ role: 'user', content: 'Qual o endereço?' }],
      temperature: 0.2,
      max_tokens: 400,
      stream: false,
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('servidor sem chave e sem nome de modelo: nao manda nenhum dos dois', async () => {
    buscar.mockResolvedValue(
      respostaJson({ choices: [{ message: { content: 'ok' } }] }),
    );

    await cliente({ chave: '', modelo: '' }).conversar([]);

    const init = buscar.mock.calls[0][1] as RequestInit;
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(JSON.parse(init.body as string)).not.toHaveProperty('model');
  });

  it.each([
    [
      'tempo esgotado',
      () =>
        Promise.reject(
          Object.assign(new Error('timeout'), { name: 'TimeoutError' }),
        ),
      'O modelo não respondeu em 20 s',
    ],
    [
      'sem rede',
      () => Promise.reject(new TypeError('fetch failed')),
      'Sem conexão com o modelo: fetch failed',
    ],
    [
      'erro HTTP',
      () => Promise.resolve(respostaJson({ error: 'x' }, 503)),
      'O modelo respondeu 503',
    ],
    [
      'corpo que nao e JSON',
      () => Promise.resolve(new Response('<html>', { status: 200 })),
      'O modelo respondeu algo que não é JSON',
    ],
    [
      'sem texto',
      () => Promise.resolve(respostaJson({ choices: [] })),
      'O modelo respondeu sem texto',
    ],
  ])('%s vira ErroDoModelo', async (_, falha, mensagem) => {
    buscar.mockImplementation(falha);

    const erro = await cliente()
      .conversar([])
      .catch((e: unknown) => e);

    expect(erro).toBeInstanceOf(ErroDoModelo);
    expect((erro as Error).message).toBe(mensagem);
  });

  it('sem IA_URL, nao esta configurado e nem tenta', async () => {
    const semUrl = cliente({ url: '' });

    expect(semUrl.configurado).toBe(false);
    expect(semUrl.descricao).toBeNull();
    await expect(semUrl.conversar([])).rejects.toBeInstanceOf(ErroDoModelo);
    expect(buscar).not.toHaveBeenCalled();
  });

  it('descricao e o modelo, ou o servidor quando o modelo e o padrao dele', () => {
    expect(cliente().descricao).toBe('qwen2.5-7b-instruct');
    expect(cliente({ modelo: '' }).descricao).toBe('10.8.0.2:8000');
  });
});
