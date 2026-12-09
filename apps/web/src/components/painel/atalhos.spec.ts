import { describe, expect, it } from 'vitest';
import type { RespostaRapida } from '../../types';
import { SUGESTOES_MAXIMAS, sugestoesDeAtalho } from './atalhos';

const resposta = (atalho: string): RespostaRapida => ({
  id: atalho,
  atalho,
  texto: `Texto de ${atalho}`,
  atualizadoEm: '2026-12-01T12:00:00.000Z',
});

const respostas = ['endereco', 'pix', 'preparo-extracao', 'horario'].map(
  resposta,
);

const atalhos = (texto: string) =>
  sugestoesDeAtalho(texto, respostas).map((item) => item.atalho);

describe('sugestoesDeAtalho (Lote 2)', () => {
  it('a barra sozinha mostra todas', () => {
    expect(atalhos('/')).toHaveLength(4);
  });

  it('quem começa com o digitado vem antes de quem só contém', () => {
    expect(atalhos('/p')).toEqual(['pix', 'preparo-extracao']);
    expect(atalhos('/ra')).toEqual(['preparo-extracao', 'horario']);
  });

  it('ignora acento e maiúscula', () => {
    expect(atalhos('/ENDEREÇO')).toEqual(['endereco']);
  });

  it('não abre fora de um atalho sozinho', () => {
    expect(atalhos('pix')).toEqual([]);
    expect(atalhos('/pix agora')).toEqual([]);
    expect(atalhos('oi /pix')).toEqual([]);
  });

  it('corta em um número que cabe na tela', () => {
    const muitas = Array.from({ length: 20 }, (_, i) => resposta(`r${i}`));

    expect(sugestoesDeAtalho('/r', muitas)).toHaveLength(SUGESTOES_MAXIMAS);
  });
});
