import { escolhaPorTexto, normalizar } from './escolha-digitada';
import { SERVICOS_ODONTOLOGIA as SERVICOS } from './triagem.mensagens';

const escolha = (texto: string | undefined) =>
  escolhaPorTexto(texto, SERVICOS)?.titulo;

describe('escolhaPorTexto (Lote 2)', () => {
  it('normaliza acento, maiuscula e pontuacao', () => {
    expect(normalizar('  Restauração / CÁRIE! ')).toBe('restauracao carie');
  });

  it('titulo inteiro, do jeito que a pessoa digitar', () => {
    expect(escolha('implante')).toBe('Implante');
    expect(escolha('Aparelho/ortodontia')).toBe('Aparelho / ortodontia');
    expect(escolha('limpeza e prevencao')).toBe('Limpeza e prevenção');
  });

  it('uma das partes do titulo', () => {
    expect(escolha('Cárie')).toBe('Restauração / cárie');
    expect(escolha('dentadura')).toBe('Prótese / dentadura');
  });

  it('uma palavra significativa, com plural simples', () => {
    expect(escolha('canal')).toBe('Tratamento de canal');
    expect(escolha('implantes')).toBe('Implante');
    expect(escolha('siso.')).toBe('Extração / siso');
  });

  it('frase livre, texto vazio e palavra sem sentido ficam de fora', () => {
    expect(escolha('quero implante')).toBeUndefined();
    expect(escolha('qual o preco?')).toBeUndefined();
    expect(escolha('de')).toBeUndefined();
    expect(escolha('')).toBeUndefined();
    expect(escolha(undefined)).toBeUndefined();
  });

  it('texto que casa com mais de uma opcao e ambiguo, e e recusado', () => {
    const opcoes = [
      { id: 'a', titulo: 'Unidade Centro' },
      { id: 'b', titulo: 'Unidade Bairro' },
    ];

    expect(escolhaPorTexto('unidade', opcoes)).toBeUndefined();
    expect(escolhaPorTexto('unidade bairro', opcoes)?.id).toBe('b');
  });

  it('criterio mais exato que acha duas opcoes nao e desempatado por um mais solto', () => {
    const opcoes = [
      { id: 'a', titulo: 'Avaliação' },
      { id: 'b', titulo: 'Avaliação' },
    ];

    expect(escolhaPorTexto('avaliacao', opcoes)).toBeUndefined();
  });
});
