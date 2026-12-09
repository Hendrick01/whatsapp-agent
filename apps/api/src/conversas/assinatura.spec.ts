import { assinar, primeiroNomeDoAtendente } from './assinatura';

describe('assinatura do atendente (Lote 2)', () => {
  it('poe o primeiro nome em negrito na primeira linha', () => {
    expect(assinar('Bom dia!', 'Ana Paula Souza')).toBe('*Ana:*\nBom dia!');
  });

  it('tira do nome o que quebraria o negrito', () => {
    expect(primeiroNomeDoAtendente('*Ana*_ Paula')).toBe('Ana');
  });

  it('sem nome, a mensagem sai como estava', () => {
    expect(assinar('Bom dia!', '  ')).toBe('Bom dia!');
    expect(assinar('Bom dia!', null)).toBe('Bom dia!');
  });

  it('nao assina duas vezes', () => {
    expect(assinar('*Ana:*\nBom dia!', 'Ana')).toBe('*Ana:*\nBom dia!');
  });
});
