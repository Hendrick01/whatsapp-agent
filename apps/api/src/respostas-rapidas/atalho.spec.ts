import { normalizarAtalho, problemaNoAtalho } from './atalho';

describe('atalho das respostas rapidas (Lote 2)', () => {
  it('guarda sem barra, minusculo e sem acento', () => {
    expect(normalizarAtalho(' /Endereço ')).toBe('endereco');
    expect(normalizarAtalho('//PIX')).toBe('pix');
  });

  it('aceita letras, numeros, hifen e sublinhado', () => {
    expect(problemaNoAtalho('preparo-extracao')).toBeNull();
    expect(problemaNoAtalho('pix_2')).toBeNull();
  });

  it('recusa espaco, simbolo, curto demais e longo demais', () => {
    expect(problemaNoAtalho('bom dia')).toMatch(/sem espaço/);
    expect(problemaNoAtalho('pix!')).toMatch(/sem espaço/);
    expect(problemaNoAtalho('-pix')).toMatch(/sem espaço/);
    expect(problemaNoAtalho('a')).toMatch(/de 2 a/);
    expect(problemaNoAtalho('a'.repeat(31))).toMatch(/de 2 a/);
  });
});
