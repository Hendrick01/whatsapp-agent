import { combinaComBusca, normalizarParaBusca } from './busca';

describe('busca sobre campo cifrado (ETP15)', () => {
  it('tira acento e caixa', () => {
    expect(normalizarParaBusca(' MÔNICA ')).toBe('monica');
  });

  it('acha por pedaco do nome, ignorando acento', () => {
    expect(combinaComBusca('moni', 'Mônica Alves', '5511970000101')).toBe(true);
    expect(combinaComBusca('ALVES', 'Mônica Alves', '5511970000101')).toBe(true);
  });

  it('acha por pedaco do telefone, que segue em claro', () => {
    expect(combinaComBusca('70000101', 'Mônica', '5511970000101')).toBe(true);
  });

  it('nao acha quem nao combina', () => {
    expect(combinaComBusca('joana', 'Mônica', '5511970000101')).toBe(false);
  });

  it('cadastro sem nome nao quebra a busca', () => {
    expect(combinaComBusca('joana', null, '5511970000101')).toBe(false);
  });

  it('termo vazio nao filtra nada', () => {
    expect(combinaComBusca('   ', null, null)).toBe(true);
  });
});
