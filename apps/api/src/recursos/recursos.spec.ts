import {
  problemaNosRecursos,
  recursosDaClinica,
  recursosPadrao,
} from './recursos';

describe('recursos por clinica (Lote 2)', () => {
  it('o que ja existia nasce ligado', () => {
    expect(recursosPadrao().automacoes).toBe(true);
  });

  it('coluna nula ou torta vale o padrao', () => {
    expect(recursosDaClinica(null)).toEqual(recursosPadrao());
    expect(recursosDaClinica('tudo')).toEqual(recursosPadrao());
    expect(recursosDaClinica({ automacoes: 'nao', outra: false })).toEqual(
      recursosPadrao(),
    );
  });

  it('o valor salvo vence o padrao', () => {
    expect(recursosDaClinica({ automacoes: false }).automacoes).toBe(false);
  });

  it('na configuracao, recusa chave desconhecida e valor nao booleano', () => {
    expect(problemaNosRecursos({ automacoes: false })).toBeNull();
    expect(problemaNosRecursos({})).toBeNull();
    expect(problemaNosRecursos({ x: true })).toMatch(/desconhecido/);
    expect(problemaNosRecursos({ automacoes: 1 })).toMatch(
      /verdadeiro ou falso/,
    );
    expect(problemaNosRecursos([])).not.toBeNull();
  });
});
