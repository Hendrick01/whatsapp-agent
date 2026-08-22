import {
  duracaoDoBloqueioEmSegundos,
  mensagemDeBloqueio,
  minutosRestantes,
  PoliticaDeTentativas,
} from './limite-tentativas';

const politica: PoliticaDeTentativas = {
  maxPorConta: 5,
  maxPorIp: 20,
  janelaMinutos: 15,
  bloqueioMinutos: 15,
  bloqueioMaxMinutos: 60,
};

describe('limite de tentativas de login (Fase 14.5)', () => {
  describe('duracao do bloqueio', () => {
    it('o primeiro bloqueio dura o tempo da politica', () => {
      expect(duracaoDoBloqueioEmSegundos(0, politica)).toBe(15 * 60);
    });

    it('dobra a cada reincidencia do dia', () => {
      expect(duracaoDoBloqueioEmSegundos(1, politica)).toBe(30 * 60);
    });

    it('nao passa do teto', () => {
      expect(duracaoDoBloqueioEmSegundos(2, politica)).toBe(60 * 60);
      // Quem insiste a noite inteira nao acumula bloqueio de dias.
      expect(duracaoDoBloqueioEmSegundos(50, politica)).toBe(60 * 60);
    });
  });

  describe('mensagem', () => {
    it('arredonda para cima: sobrar 1s ainda e "1 minuto"', () => {
      expect(minutosRestantes(1)).toBe(1);
      expect(mensagemDeBloqueio(1)).toContain('1 minuto.');
    });

    it('usa plural quando ha mais de um minuto', () => {
      expect(mensagemDeBloqueio(14 * 60)).toContain('14 minutos');
    });

    it('nao diz se a conta existe nem quantas tentativas faltavam', () => {
      const mensagem = mensagemDeBloqueio(900);

      expect(mensagem).not.toMatch(/conta|e-mail|usuario|tentativas restantes/i);
    });
  });
});
