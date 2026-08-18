import { escolherAtendente } from './distribuicao';

describe('escolherAtendente', () => {
  it('escolhe quem tem menos conversas ativas (exemplo da ETP9)', () => {
    // A com 5 conversas, B com 2: a proxima vai para B.
    expect(
      escolherAtendente([
        { usuarioId: 'a', carga: 5 },
        { usuarioId: 'b', carga: 2 },
      ]),
    ).toBe('b');
  });

  it('conta sugestoes pendentes como carga futura', () => {
    // Sem isso, varias conversas chegando juntas cairiam todas na mesma pessoa
    // antes de qualquer uma ser assumida.
    expect(
      escolherAtendente([
        { usuarioId: 'a', carga: 2, sugestoes: 3 },
        { usuarioId: 'b', carga: 3, sugestoes: 0 },
      ]),
    ).toBe('b');
  });

  it('desempata de forma estavel, para a sugestao ser previsivel', () => {
    const candidatos = [
      { usuarioId: 'b', carga: 1 },
      { usuarioId: 'a', carga: 1 },
    ];

    expect(escolherAtendente(candidatos)).toBe('a');
    expect(escolherAtendente([...candidatos].reverse())).toBe('a');
  });

  it('sem ninguem online nao ha sugestao', () => {
    expect(escolherAtendente([])).toBeUndefined();
  });

  it('nao altera a lista recebida', () => {
    const candidatos = [
      { usuarioId: 'b', carga: 5 },
      { usuarioId: 'a', carga: 1 },
    ];

    escolherAtendente(candidatos);

    expect(candidatos[0].usuarioId).toBe('b');
  });
});
