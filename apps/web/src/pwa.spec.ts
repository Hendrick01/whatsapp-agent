import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Painel instalável no celular (Lote 3, item 23). */

// Caminho montado à mão: o Vite reescreve `new URL(..., import.meta.url)`.
const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

const arquivo = (relativo: string): string => join(RAIZ, relativo);

const ler = (relativo: string): string =>
  readFileSync(arquivo(relativo), 'utf8');

/** Largura e altura do PNG, lidas do cabeçalho IHDR. */
function tamanhoDoPng(relativo: string): [number, number] {
  const png = readFileSync(arquivo(relativo));
  expect(png.subarray(1, 4).toString('ascii')).toBe('PNG');
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
}

describe('manifesto e ícones', () => {
  const manifesto = JSON.parse(ler('public/manifest.webmanifest')) as {
    display: string;
    start_url: string;
    icons: { src: string; sizes: string; purpose: string }[];
  };

  it('abre como aplicativo, na página inicial', () => {
    expect(manifesto.display).toBe('standalone');
    expect(manifesto.start_url).toBe('/');
  });

  it('cada ícone existe com o tamanho declarado, e há um maskable de 512', () => {
    for (const icone of manifesto.icons) {
      const [largura, altura] = tamanhoDoPng(`public${icone.src}`);
      expect(`${largura}x${altura}`).toBe(icone.sizes);
    }

    expect(manifesto.icons).toContainEqual(
      expect.objectContaining({ sizes: '512x512', purpose: 'maskable' }),
    );
  });

  it('o index liga o manifesto e o ícone do iPhone', () => {
    const index = ler('index.html');

    expect(index).toContain(
      '<link rel="manifest" href="/manifest.webmanifest" />',
    );
    expect(index).toContain('href="/icons/apple-touch-icon.png"');
    expect(tamanhoDoPng('public/icons/apple-touch-icon.png')).toEqual([
      180, 180,
    ]);
  });
});

describe('service worker', () => {
  type Ouvinte = (evento: unknown) => void;

  const ORIGEM = 'https://painel.clinica.com.br';
  const ouvintes: Record<string, Ouvinte> = {};
  const cache = { addAll: vi.fn(), put: vi.fn() };
  const caches = {
    open: vi.fn(),
    match: vi.fn(),
    keys: vi.fn(),
    delete: vi.fn(),
  };
  const buscar = vi.fn();
  const resposta = (ok = true) => ({ ok, clone: () => ({ copia: true }) });

  function evento(
    caminho: string,
    opcoes: { method?: string; mode?: string; origem?: string } = {},
  ) {
    const pendentes: Promise<unknown>[] = [];
    return {
      request: {
        url: `${opcoes.origem ?? ORIGEM}${caminho}`,
        method: opcoes.method ?? 'GET',
        mode: opcoes.mode ?? 'cors',
      },
      respondWith: vi.fn((p: Promise<unknown>) => pendentes.push(p)),
      waitUntil: vi.fn((p: Promise<unknown>) => pendentes.push(p)),
      pendentes,
    };
  }

  beforeEach(() => {
    vi.resetAllMocks();
    caches.open.mockResolvedValue(cache);
    const self = {
      addEventListener: (tipo: string, ouvinte: Ouvinte) => {
        ouvintes[tipo] = ouvinte;
      },
      location: { origin: ORIGEM },
      skipWaiting: vi.fn(),
      clients: { claim: vi.fn() },
    };
    new Function('self', 'caches', 'fetch', ler('public/sw.js'))(
      self,
      caches,
      buscar,
    );
  });

  it.each([
    ['/api/conversas', {}],
    ['/api/auth/refresh', { method: 'POST' }],
    ['/socket.io/?EIO=4', {}],
    ['/assets/x.js', { origem: 'https://outro.site' }],
  ])('%s nao passa pelo service worker', (caminho, opcoes) => {
    const e = evento(caminho, opcoes);

    ouvintes.fetch(e);

    expect(e.respondWith).not.toHaveBeenCalled();
  });

  it('pagina vem da rede e a casca fica guardada para quando faltar rede', async () => {
    buscar.mockResolvedValue(resposta());
    const e = evento('/conversas', { mode: 'navigate' });

    ouvintes.fetch(e);
    await Promise.all(e.pendentes);
    await Promise.all(e.pendentes);

    expect(buscar).toHaveBeenCalled();
    expect(cache.put).toHaveBeenCalledWith('/', { copia: true });
  });

  it('sem rede, a pagina e a ultima casca guardada', async () => {
    buscar.mockRejectedValue(new TypeError('offline'));
    caches.match.mockResolvedValue('casca');
    const e = evento('/', { mode: 'navigate' });

    ouvintes.fetch(e);

    await expect(e.pendentes[0]).resolves.toBe('casca');
    expect(caches.match).toHaveBeenCalledWith('/');
  });

  it('ao instalar, guarda o tema.js junto com a casca', async () => {
    const e = evento('/');

    ouvintes.install(e);
    await Promise.all(e.pendentes);

    expect(cache.addAll).toHaveBeenCalledWith(
      expect.arrayContaining(['/', '/tema.js']),
    );
  });

  it('tema.js vem da rede e fica guardado', async () => {
    const daRede = resposta();
    buscar.mockResolvedValue(daRede);
    const e = evento('/tema.js', { mode: 'no-cors' });

    ouvintes.fetch(e);

    await expect(e.pendentes[0]).resolves.toBe(daRede);
    await Promise.all(e.pendentes);
    expect(cache.put).toHaveBeenCalledWith('/tema.js', { copia: true });
  });

  it('sem rede, o tema.js e o guardado', async () => {
    buscar.mockRejectedValue(new TypeError('offline'));
    caches.match.mockResolvedValue('tema guardado');
    const e = evento('/tema.js', { mode: 'no-cors' });

    ouvintes.fetch(e);

    await expect(e.pendentes[0]).resolves.toBe('tema guardado');
    expect(caches.match).toHaveBeenCalledWith('/tema.js');
  });

  it('arquivo de /assets/ ja guardado nem vai a rede', async () => {
    caches.match.mockResolvedValue('guardado');
    const e = evento('/assets/index-abc123.js');

    ouvintes.fetch(e);

    await expect(e.pendentes[0]).resolves.toBe('guardado');
    expect(buscar).not.toHaveBeenCalled();
  });

  it('ao ativar, apaga o que versoes anteriores guardaram', async () => {
    caches.keys.mockResolvedValue(['painel-v1', 'painel-v2']);
    const e = evento('/');

    ouvintes.activate(e);
    await Promise.all(e.pendentes);

    expect(caches.delete).toHaveBeenCalledWith('painel-v1');
    expect(caches.delete).not.toHaveBeenCalledWith('painel-v2');
  });
});

describe('alvos de toque', () => {
  const css = ler('src/index.css');

  it('no celular, campos com 16px e alvos com 44px', () => {
    const bloco = css.slice(
      css.indexOf('@media (pointer: coarse), (max-width: 760px)'),
    );

    expect(bloco).toMatch(/textarea \{\s*font-size: 16px;/);
    expect(bloco).toMatch(/min-height: 44px;/);
  });
});
