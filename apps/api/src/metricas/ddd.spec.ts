import { cidadePeloTelefone } from './ddd';

describe('cidadePeloTelefone (ETP12)', () => {
  it('reconhece o DDD no formato que a Meta manda', () => {
    expect(cidadePeloTelefone('5511970000101')).toBe('São Paulo');
    expect(cidadePeloTelefone('5531988887777')).toBe('Belo Horizonte');
    expect(cidadePeloTelefone('5571988887777')).toBe('Salvador');
  });

  it('aceita numero fixo (oito digitos) alem do celular', () => {
    expect(cidadePeloTelefone('554133334444')).toBe('Curitiba');
  });

  it('nao chuta cidade para numero de fora do Brasil', () => {
    expect(cidadePeloTelefone('12025550123')).toBeNull();
    expect(cidadePeloTelefone('351912345678')).toBeNull();
  });

  it('devolve null para DDD inexistente ou numero incompleto', () => {
    expect(cidadePeloTelefone('5510999999999')).toBeNull();
    expect(cidadePeloTelefone('5511')).toBeNull();
    expect(cidadePeloTelefone('')).toBeNull();
  });

  it('ignora formatacao no telefone', () => {
    expect(cidadePeloTelefone('+55 (11) 97000-0101')).toBe('São Paulo');
  });
});
