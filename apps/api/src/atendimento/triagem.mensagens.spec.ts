import { ROTEIRO_PADRAO, textoDoBot } from '../roteiro/roteiro';
import { Textos } from './triagem.mensagens';

/** Limite do corpo de mensagem com botoes na Cloud API. */
const CORPO_DE_BOTOES = 1024;

describe('textos da triagem (Lote 2, item 13)', () => {
  it('saudacao e consentimento juntos cabem num balao de botoes', () => {
    // Nome de clinica bem acima do comum, para sobrar margem.
    const clinica = 'C'.repeat(120);
    const saudacao = textoDoBot(ROTEIRO_PADRAO, 'saudacao', { empresa: clinica });
    const corpo = `${saudacao}\n\n${Textos.consentimento(clinica)}`;

    expect(corpo.length).toBeLessThanOrEqual(CORPO_DE_BOTOES);
  });
});
