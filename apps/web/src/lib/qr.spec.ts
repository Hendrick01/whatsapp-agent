import { describe, expect, it } from 'vitest';
import {
  PROPORCAO_DA_LOGO,
  ehLinkDeCanal,
  ladoDoQr,
  linkDoNumero,
  svgComLogo,
  mensagemDaUnidade,
} from './qr';

const QR =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 41 41" shape-rendering="crispEdges"><path fill="#ffffff" d="M0 0h41v41H0z"/></svg>\n';

describe('qr (Lote 3)', () => {
  it('link do numero igual ao da API: so digitos e mensagem codificada', () => {
    expect(linkDoNumero('+55 (11) 98765-4321', 'Olá! Quero marcar')).toBe(
      'https://wa.me/5511987654321?text=Ol%C3%A1!%20Quero%20marcar',
    );
    expect(linkDoNumero('5511987654321')).toBe('https://wa.me/5511987654321');
  });

  it('reconhece o link de canal', () => {
    expect(
      ehLinkDeCanal('https://whatsapp.com/channel/0029VaABCDEFGHIJ12'),
    ).toBe(true);
    expect(ehLinkDeCanal('https://wa.me/5511987654321')).toBe(false);
  });

  it('le o lado do viewBox', () => {
    expect(ladoDoQr(QR)).toBe(41);
    expect(() => ladoDoQr('<svg></svg>')).toThrow();
  });

  it('sem logo, o QR volta como veio', () => {
    expect(svgComLogo(QR, null)).toBe(QR);
  });

  it('com logo, placa branca centrada com o lado combinado e a imagem dentro', () => {
    const svg = svgComLogo(QR, 'data:image/png;base64,AAAA');
    const placa = /<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)"/.exec(svg);

    expect(svg.trim().endsWith('</svg>')).toBe(true);
    expect(Number(placa?.[3])).toBeCloseTo(41 * PROPORCAO_DA_LOGO, 2);
    expect(Number(placa?.[1]) * 2 + Number(placa?.[3])).toBeCloseTo(41, 2);
    expect(svg).toContain('href="data:image/png;base64,AAAA"');
    // Bem abaixo dos 30% que a correcao H recupera.
    expect(PROPORCAO_DA_LOGO ** 2).toBeLessThan(0.1);
  });

  it('a logo nao fecha o atributo nem abre tag', () => {
    const svg = svgComLogo(QR, 'data:x"/><script>');

    expect(svg).not.toContain('<script>');
    expect(svg).toContain('href="data:x&quot;/>&lt;script>"');
  });
});

describe('mensagemDaUnidade (Lote 5)', () => {
  it('poe a marca da unidade no fim, so quando ha unidade', () => {
    expect(mensagemDaUnidade(' Oi! ', 'centro')).toBe('Oi! #centro');
    expect(mensagemDaUnidade('Oi!', null)).toBe('Oi!');
    expect(mensagemDaUnidade('', 'centro')).toBe('#centro');
  });
});
