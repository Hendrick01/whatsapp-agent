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

  describe('telefone brasileiro e o nono digito', () => {
    // O que a Meta grava quando o paciente escreve: `wa_id` sem o nono digito.
    const gravadoSemNono = '559591110295';
    // O que ela grava quando o DDD mantem o nono.
    const gravadoComNono = '5511970000101';

    it('acha digitando o numero com o nono, gravado sem ele', () => {
      expect(combinaComBusca('5595991110295', null, gravadoSemNono)).toBe(true);
      expect(combinaComBusca('95991110295', null, gravadoSemNono)).toBe(true);
      expect(combinaComBusca('991110295', null, gravadoSemNono)).toBe(true);
    });

    it('acha digitando o numero sem o nono, gravado com ele', () => {
      expect(combinaComBusca('551170000101', null, gravadoComNono)).toBe(true);
    });

    it('ignora a mascara que o atendente digita', () => {
      expect(combinaComBusca('(95) 99111-0295', null, gravadoSemNono)).toBe(
        true,
      );
      expect(combinaComBusca('+55 95 9111-0295', null, gravadoSemNono)).toBe(
        true,
      );
    });

    it('continua nao achando numero de outra pessoa', () => {
      expect(combinaComBusca('5595988887777', null, gravadoSemNono)).toBe(false);
    });

    it('termo com letra nao vira busca por telefone', () => {
      // Sem essa guarda, "maria 9" casaria com todo mundo que tem 9 no numero.
      expect(combinaComBusca('maria 9', null, gravadoSemNono)).toBe(false);
    });
  });
});
