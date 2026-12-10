import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COR_DA_MOLDURA } from './lib/tema';

/** Tema claro (Lote 13): o que acontece antes do React e o que o CSS promete. */

// Caminho montado a mao, como em pwa.spec.ts: o Vite reescreve import.meta.url.
const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const ler = (relativo: string): string => readFileSync(join(RAIZ, relativo), 'utf8');

describe('public/tema.js (antes da primeira pintura)', () => {
  const script = ler('public/tema.js');
  const rodar = () => new Function(script)();

  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.tema;
    document.head.innerHTML =
      '<meta name="color-scheme" content="dark" />' +
      '<meta name="theme-color" content="#0b1220" />';
  });

  afterEach(() => {
    delete document.documentElement.dataset.tema;
    document.head.innerHTML = '';
  });

  it('quem escolheu o claro ja abre claro, com a moldura clara', () => {
    localStorage.setItem('tema', 'claro');

    rodar();

    expect(document.documentElement.dataset.tema).toBe('claro');
    expect(
      document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    ).toBe(COR_DA_MOLDURA.claro);
    expect(
      document.querySelector('meta[name="color-scheme"]')?.getAttribute('content'),
    ).toBe('light');
  });

  it('sem escolha, ou com o escuro escolhido, nada muda', () => {
    rodar();
    expect(document.documentElement.dataset.tema).toBeUndefined();

    localStorage.setItem('tema', 'escuro');
    rodar();
    expect(document.documentElement.dataset.tema).toBeUndefined();
  });

  it('navegador que recusa o armazenamento abre escuro, sem erro', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });

    expect(rodar).not.toThrow();
    expect(document.documentElement.dataset.tema).toBeUndefined();
  });

  it('o index carrega o script de arquivo (a CSP bloqueia inline), depois das metas', () => {
    const index = ler('index.html');
    const posicao = index.indexOf('<script src="/tema.js"></script>');

    expect(posicao).toBeGreaterThan(index.indexOf('name="theme-color"'));
    expect(posicao).toBeGreaterThan(index.indexOf('name="color-scheme"'));
    expect(posicao).toBeLessThan(index.indexOf('</head>'));
  });
});

describe('tokens do tema claro', () => {
  const css = ler('src/index.css');
  const bloco = (seletor: string): string => {
    const inicio = css.indexOf(`${seletor} {`);
    return css.slice(inicio, css.indexOf('\n}', inicio));
  };
  const tokens = (texto: string): Map<string, string> =>
    new Map(
      [...texto.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, nome, valor]) => [
        nome,
        valor.trim(),
      ]),
    );

  const escuro = tokens(bloco(':root'));
  const claro = tokens(bloco(":root[data-tema='claro']"));

  it('so troca tokens que o escuro ja tem (sem nome digitado errado)', () => {
    expect(claro.size).toBeGreaterThan(10);
    for (const nome of claro.keys()) {
      expect(escuro.has(nome), nome).toBe(true);
    }
  });

  /** Contraste WCAG entre duas cores #rrggbb. */
  function contraste(a: string, b: string): number {
    const luminancia = (hex: string) => {
      const [r, g, bl] = [1, 3, 5].map((i) => {
        const canal = parseInt(hex.slice(i, i + 2), 16) / 255;
        return canal <= 0.03928 ? canal / 12.92 : ((canal + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
    };
    const [clara, escura] = [luminancia(a), luminancia(b)].sort((x, y) => y - x);
    return (clara + 0.05) / (escura + 0.05);
  }

  it('todo texto do claro passa de 4,5:1 no fundo e no cartao', () => {
    const textos = ['--text', '--muted', '--up', '--down', '--atencao', '--acento-texto', '--ia-texto'];

    for (const fundo of ['--bg', '--card']) {
      for (const texto of textos) {
        const razao = contraste(claro.get(texto)!, claro.get(fundo)!);
        expect(razao, `${texto} sobre ${fundo}: ${razao.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('as bolhas do chat claro seguem legiveis com o texto escuro', () => {
    for (const bolha of ['--bolha-enviada', '--bolha-bot']) {
      expect(contraste(claro.get('--text')!, claro.get(bolha)!)).toBeGreaterThanOrEqual(7);
    }
  });
});
