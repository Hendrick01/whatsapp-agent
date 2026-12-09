import { ROTEIRO_PADRAO, textoDoBot } from '../roteiro/roteiro';
import {
  CONSENTIMENTOS,
  Textos,
  VERSAO_DO_CONSENTIMENTO,
} from './triagem.mensagens';

/** Limite do corpo de mensagem com botoes na Cloud API. */
const CORPO_DE_BOTOES = 1024;

describe('consentimento versionado (Lote 7)', () => {
  it('a versao 1 continua sendo o texto que os clientes antigos aceitaram', () => {
    expect(CONSENTIMENTOS[1]('Sorriso')).toBe(
      'Antes de continuar: para te atender, a Sorriso vai guardar seu nome, telefone e o tratamento que você procura, ' +
        'usados apenas no seu atendimento e nunca vendidos a terceiros. ' +
        'Você pode pedir a exclusão dos seus dados a qualquer momento por aqui mesmo. Você concorda?',
    );
  });

  it('o bot pede a versao mais nova, que serve a qualquer ramo', () => {
    const versoes = Object.keys(CONSENTIMENTOS).map(Number);

    expect(VERSAO_DO_CONSENTIMENTO).toBe(Math.max(...versoes));
    expect(Textos.consentimento('Loja Flor')).toBe(
      CONSENTIMENTOS[VERSAO_DO_CONSENTIMENTO]('Loja Flor'),
    );
    expect(Textos.consentimento('Loja Flor')).toContain(
      'a Loja Flor vai guardar seu nome, telefone e o assunto da conversa',
    );
    expect(Textos.consentimento('Loja Flor')).not.toMatch(
      /tratamento|paciente|cl[ií]nica|consulta/i,
    );
  });
});

describe('textos da triagem (Lote 2, item 13)', () => {
  it('saudacao e consentimento juntos cabem num balao de botoes', () => {
    // Nome de clinica bem acima do comum, para sobrar margem.
    const clinica = 'C'.repeat(120);
    const saudacao = textoDoBot(ROTEIRO_PADRAO, 'saudacao', { empresa: clinica });
    const corpo = `${saudacao}\n\n${Textos.consentimento(clinica)}`;

    expect(corpo.length).toBeLessThanOrEqual(CORPO_DE_BOTOES);
  });
});
