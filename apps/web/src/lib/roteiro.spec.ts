import { describe, expect, it } from 'vitest';
import type { RoteiroDoBot } from '../types';
import { formatarComoWhatsapp, renderizar, textoDoBot } from './roteiro';

/** Mesmos casos de `apps/api/src/roteiro/roteiro.spec.ts`. */
describe('renderizar (mesma regra da API)', () => {
  it('troca as variaveis', () => {
    expect(
      renderizar('Oi, {nome}! Aqui é a {empresa}.', {
        nome: 'Ana',
        empresa: 'Sorriso',
      }),
    ).toBe('Oi, Ana! Aqui é a Sorriso.');
  });

  it('trecho entre colchetes some quando falta uma variavel dele', () => {
    const modelo = '[Obrigado, {nome}! ]Qual a sua idade?';

    expect(renderizar(modelo, { nome: 'Ana' })).toBe(
      'Obrigado, Ana! Qual a sua idade?',
    );
    expect(renderizar(modelo, {})).toBe('Qual a sua idade?');
    expect(renderizar(modelo, { nome: '   ' })).toBe('Qual a sua idade?');
  });

  it('trecho entre colchetes sem variavel fica sempre', () => {
    expect(renderizar('Olá[ e bem-vindo]!', {})).toBe('Olá e bem-vindo!');
  });

  it('nao deixa espaco duplo nem nas pontas, e preserva quebra de linha', () => {
    expect(renderizar('Oi [{nome}] tudo bem?\nAté já ', {})).toBe(
      'Oi tudo bem?\nAté já',
    );
  });

  it('textoDoBot preenche rotulo da lista e faixa de idade', () => {
    const roteiro = {
      textos: {
        servicoInvalido: 'Toque em "{rotuloLista}"',
        idadeInvalida: 'Entre {idadeMinima} e {idadeMaxima}',
      },
      servicos: [],
      rotuloLista: 'Escolher',
    } as unknown as RoteiroDoBot;

    expect(textoDoBot(roteiro, 'servicoInvalido')).toBe('Toque em "Escolher"');
    expect(textoDoBot(roteiro, 'idadeInvalida')).toBe('Entre 1 e 120');
  });
});

describe('formatarComoWhatsapp', () => {
  it('negrito e italico viram trechos com estilo', () => {
    expect(formatarComoWhatsapp('Oi *Ana*, tudo _bem_?')).toEqual([
      { texto: 'Oi ' },
      { texto: 'Ana', negrito: true },
      { texto: ', tudo ' },
      { texto: 'bem', italico: true },
      { texto: '?' },
    ]);
  });

  it('asterisco sozinho fica como foi escrito', () => {
    expect(formatarComoWhatsapp('5 * 3')).toEqual([{ texto: '5 * 3' }]);
  });
});
