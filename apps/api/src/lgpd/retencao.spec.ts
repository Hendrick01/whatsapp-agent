import {
  cortesDeRetencao,
  subtrairDias,
  subtrairMeses,
  telefoneAnonimo,
} from './retencao';

const AGORA = new Date('2026-08-19T12:00:00.000Z');

describe('politica de retencao (ETP15)', () => {
  it('lead sai antes do paciente, e a recusa antes dos dois', () => {
    const cortes = cortesDeRetencao(AGORA, {
      leadMeses: 24,
      pacienteMeses: 60,
      recusaDias: 30,
    });

    expect(cortes.lead).toEqual(new Date('2024-08-19T12:00:00.000Z'));
    expect(cortes.paciente).toEqual(new Date('2021-08-19T12:00:00.000Z'));
    expect(cortes.recusa).toEqual(new Date('2026-07-20T12:00:00.000Z'));
    expect(cortes.paciente.getTime()).toBeLessThan(cortes.lead.getTime());
    expect(cortes.recusa.getTime()).toBeGreaterThan(cortes.lead.getTime());
  });

  it('subtrair meses atravessa o ano', () => {
    expect(subtrairMeses(new Date('2026-01-15T00:00:00.000Z'), 2)).toEqual(
      new Date('2025-11-15T00:00:00.000Z'),
    );
  });

  it('subtrair dias atravessa o mes', () => {
    expect(subtrairDias(new Date('2026-03-02T00:00:00.000Z'), 3)).toEqual(
      new Date('2026-02-27T00:00:00.000Z'),
    );
  });

  it('nao altera a data recebida', () => {
    const referencia = new Date(AGORA);
    subtrairMeses(referencia, 12);

    expect(referencia).toEqual(AGORA);
  });

  describe('telefone anonimo', () => {
    it('guarda pais e DDD, para o "leads por cidade" nao mudar de valor', () => {
      expect(telefoneAnonimo('5511987654321', 'abc123')).toBe('5511abc123');
    });

    it('numero curto ou estranho ainda vira um valor utilizavel', () => {
      expect(telefoneAnonimo('55', 'abc123')).toBe('55abc123');
      expect(telefoneAnonimo('', 'abc123')).toBe('55abc123');
    });

    it('nao devolve nenhum digito do numero original', () => {
      const anonimo = telefoneAnonimo('5511987654321', 'abc123');

      expect(anonimo).not.toContain('987654321');
    });
  });
});
