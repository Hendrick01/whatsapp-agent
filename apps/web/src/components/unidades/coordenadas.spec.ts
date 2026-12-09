import { describe, expect, it } from 'vitest';
import { escreverCoordenadas, lerCoordenadas } from './coordenadas';

describe('coordenadas da unidade (Lote 5)', () => {
  it('le o que o Google Maps copia', () => {
    expect(lerCoordenadas('-23.55052, -46.63331')).toEqual({
      latitude: -23.55052,
      longitude: -46.63331,
    });
  });

  it('aceita virgula decimal separada por ponto e virgula', () => {
    expect(lerCoordenadas('-23,5505; -46,6333')).toEqual({
      latitude: -23.5505,
      longitude: -46.6333,
    });
  });

  it('vazio tira do mapa; o resto e invalido', () => {
    expect(lerCoordenadas('  ')).toBeNull();
    expect(lerCoordenadas('Rua Augusta, 100')).toBe('invalido');
    expect(lerCoordenadas('-23,5505 -46,6333')).toBe('invalido');
    expect(lerCoordenadas('95, 10')).toBe('invalido');
  });

  it('escreve de volta no mesmo formato', () => {
    expect(escreverCoordenadas({ latitude: -23.5, longitude: -46.6 })).toBe(
      '-23.5, -46.6',
    );
    expect(escreverCoordenadas({ latitude: null, longitude: null })).toBe('');
  });
});
