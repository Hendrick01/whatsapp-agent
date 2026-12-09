import { contarMensagens, limitesDoMes, mesDe, somarReais } from './uso';

describe('uso por empresa (Lote 9)', () => {
  describe('limitesDoMes', () => {
    it('fecha o mes no relogio de Sao Paulo', () => {
      expect(limitesDoMes('2026-11', 'America/Sao_Paulo')).toEqual({
        de: new Date('2026-11-01T03:00:00Z'),
        ate: new Date('2026-12-01T03:00:00Z'),
      });
    });

    it('dezembro termina no comeco de janeiro do ano seguinte', () => {
      expect(limitesDoMes('2026-12', 'America/Sao_Paulo').ate).toEqual(
        new Date('2027-01-01T03:00:00Z'),
      );
    });

    it('cada fuso tem a sua virada', () => {
      expect(limitesDoMes('2026-12', 'America/Manaus').de).toEqual(
        new Date('2026-12-01T04:00:00Z'),
      );
      // Do outro lado do mundo o mes comeca ainda em novembro, em UTC.
      expect(limitesDoMes('2026-12', 'Asia/Tokyo').de).toEqual(
        new Date('2026-11-30T15:00:00Z'),
      );
    });

    it('recusa mes fora do formato', () => {
      for (const mes of ['2026-13', '2026-1', '26-12', 'dezembro']) {
        expect(() => limitesDoMes(mes, 'America/Sao_Paulo')).toThrow(
          /Mes invalido/,
        );
      }
    });
  });

  it('mesDe olha o relogio do fuso, e nao o UTC', () => {
    const instante = new Date('2027-01-01T02:00:00Z');

    expect(mesDe(instante, 'America/Sao_Paulo')).toBe('2026-12');
    expect(mesDe(instante, 'Asia/Tokyo')).toBe('2027-01');
  });

  it('conta recebidas, enviadas aceitas e falhas; nota interna e pendente ficam fora', () => {
    expect(
      contarMensagens([
        { remetente: 'CLIENTE', statusEntrega: 'PENDENTE', mensagens: 7 },
        { remetente: 'BOT', statusEntrega: 'ENTREGUE', mensagens: 3 },
        { remetente: 'ATENDENTE', statusEntrega: 'LIDA', mensagens: 2 },
        { remetente: 'SISTEMA', statusEntrega: 'ENVIADA', mensagens: 1 },
        { remetente: 'ATENDENTE', statusEntrega: 'FALHOU', mensagens: 4 },
        { remetente: 'SISTEMA', statusEntrega: 'INTERNA', mensagens: 9 },
        { remetente: 'BOT', statusEntrega: 'PENDENTE', mensagens: 5 },
      ]),
    ).toEqual({ recebidas: 7, enviadas: 6, falharam: 4 });
  });

  it('soma reais sem sobra de ponto flutuante', () => {
    expect(somarReais([0.1, 0.2])).toBe(0.3);
    expect(somarReais([])).toBe(0);
  });
});
