import { describe, expect, it } from 'vitest';
import { dataCompleta, datasDaTela, datasParaTela } from './datasDeFeriado';

describe('datas de feriado (Lote 1)', () => {
  it('converte do servidor para a tela', () => {
    expect(datasParaTela(['12-24', '2027-01-02'])).toBe('24/12\n02/01/2027');
    expect(datasParaTela([])).toBe('');
  });

  it('converte da tela para o servidor, aceitando dia e mês sem zero', () => {
    expect(datasDaTela('24/12\n2/1/2027, 7/9\n\n')).toEqual({
      datas: ['12-24', '2027-01-02', '09-07'],
      invalidas: [],
    });
  });

  it('devolve as linhas que não são data, como foram digitadas', () => {
    expect(datasDaTela('31/02\namanhã\n29/02/2027\n29/02')).toEqual({
      datas: ['02-29'],
      invalidas: ['31/02', 'amanhã', '29/02/2027'],
    });
  });

  it('não repete a mesma data', () => {
    expect(datasDaTela('24/12\n24/12').datas).toEqual(['12-24']);
  });

  it('mostra a data completa', () => {
    expect(dataCompleta('2026-12-25')).toBe('25/12/2026');
  });
});
