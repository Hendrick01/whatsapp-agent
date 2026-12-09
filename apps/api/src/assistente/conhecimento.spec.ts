import {
  blocoDeConhecimento,
  CARACTERES_NO_CONTEXTO,
  escolherConhecimentos,
  ItemDeConhecimento,
  limparPalavrasChave,
  problemaNoConhecimento,
  termos,
} from './conhecimento';

let sequencia = 0;

function item(
  titulo: string,
  conteudo: string,
  parcial: Partial<ItemDeConhecimento> = {},
): ItemDeConhecimento {
  sequencia += 1;
  return {
    id: `item-${sequencia}`,
    tipo: 'PERGUNTA',
    titulo,
    conteudo,
    palavrasChave: [],
    respondeSozinha: false,
    atualizadoEm: new Date('2026-12-01T00:00:00.000Z'),
    ...parcial,
  };
}

const titulos = (escolhidos: { item: ItemDeConhecimento }[]) =>
  escolhidos.map(({ item: i }) => i.titulo);

describe('base de conhecimento da secretaria (Lote 6)', () => {
  describe('termos', () => {
    it('sem acento, sem palavra vazia e no singular', () => {
      expect(termos('Vocês aceitam cartões de crédito?')).toEqual([
        'aceitam',
        'cartao',
        'credito',
      ]);
    });

    it('cumprimento nao tem assunto', () => {
      expect(termos('Oi, boa tarde! Tudo bem?')).toEqual([]);
    });
  });

  describe('escolherConhecimentos', () => {
    // Uma loja, para mostrar que nada aqui supoe clinica.
    const loja = [
      item(
        'Formas de pagamento',
        'Pix, cartão de crédito em até 3x e boleto.',
        {
          tipo: 'POLITICA',
          palavrasChave: ['parcelar', 'pix', 'boleto'],
        },
      ),
      item('Prazo de entrega', 'Entregamos em até 2 dias úteis na capital.', {
        tipo: 'POLITICA',
        palavrasChave: ['frete', 'envio'],
      }),
      item(
        'Vestido longo floral',
        'R$ 189, tamanhos P ao GG, em azul e verde.',
        {
          tipo: 'PRODUTO',
        },
      ),
      item('Troca e devolução', 'Troca em até 30 dias, com a etiqueta.', {
        tipo: 'POLITICA',
      }),
    ];

    it('acha o item pela palavra-chave, mesmo com outra forma da palavra', () => {
      expect(
        titulos(escolherConhecimentos('vocês parcelam no cartão?', loja)),
      ).toEqual(['Formas de pagamento']);
    });

    it('acha pelo titulo e deixa de fora o que nao tem a ver', () => {
      expect(
        titulos(
          escolherConhecimentos('qual o prazo de entrega pra Campinas?', loja),
        ),
      ).toEqual(['Prazo de entrega']);
    });

    it('produto pelo nome, e o mais relevante primeiro', () => {
      expect(
        titulos(
          escolherConhecimentos(
            'tem o vestido floral no tamanho G? e o frete?',
            loja,
          ),
        ),
      ).toEqual(['Vestido longo floral', 'Prazo de entrega']);
    });

    it('cumprimento nao leva nada ao modelo', () => {
      expect(escolherConhecimentos('oi, bom dia!', loja)).toEqual([]);
    });

    it('empate fica com o mais recente', () => {
      const antigo = item('Horário de sábado', 'Das 9h às 13h.', {
        atualizadoEm: new Date('2026-01-01T00:00:00.000Z'),
      });
      const novo = item('Horário de sábado (novo)', 'Das 8h às 12h.', {
        atualizadoEm: new Date('2026-12-01T00:00:00.000Z'),
      });

      expect(
        titulos(
          escolherConhecimentos('qual o horário no sábado?', [antigo, novo]),
        ),
      ).toEqual(['Horário de sábado (novo)', 'Horário de sábado']);
    });

    it('respeita o limite de itens e de caracteres', () => {
      const muitos = Array.from({ length: 10 }, (_, i) =>
        item(`Bolo ${i}`, 'Bolo de chocolate.'),
      );
      expect(escolherConhecimentos('tem bolo?', muitos)).toHaveLength(6);

      const grande = item('Bolo grande', 'x'.repeat(CARACTERES_NO_CONTEXTO));
      const pequeno = item('Bolo pequeno', 'Fatia de bolo.');
      expect(
        titulos(escolherConhecimentos('tem bolo?', [grande, pequeno])),
      ).toEqual(['Bolo pequeno']);
    });
  });

  describe('blocoDeConhecimento', () => {
    it('numera os itens com o tipo, para o modelo citar', () => {
      expect(
        blocoDeConhecimento([
          item('Consulta inicial', 'A primeira reunião é gratuita.', {
            tipo: 'SERVICO',
          }),
        ]),
      ).toContain(
        '[1] Serviço · Consulta inicial: A primeira reunião é gratuita.',
      );
    });

    it('sem item, diz que nada foi cadastrado', () => {
      expect(blocoDeConhecimento([])).toMatch(/nada cadastrado ainda/);
    });
  });

  describe('validacao', () => {
    const valido = {
      tipo: 'PRODUTO',
      titulo: 'Pão de fermentação natural',
      conteudo: 'Sai do forno às 7h e às 16h.',
    };

    it('novo exige tipo, titulo e conteudo', () => {
      expect(problemaNoConhecimento(valido, true)).toBeNull();
      expect(
        problemaNoConhecimento({ ...valido, tipo: 'RECEITA' }, true),
      ).toMatch(/Tipo desconhecido/);
      expect(problemaNoConhecimento({ ...valido, titulo: '  ' }, true)).toMatch(
        /título/,
      );
      expect(
        problemaNoConhecimento({ ...valido, conteudo: undefined }, true),
      ).toMatch(/Escreva/);
    });

    it('edicao confere so o que veio', () => {
      expect(problemaNoConhecimento({ ativo: false }, false)).toBeNull();
      expect(problemaNoConhecimento({ ativo: 'sim' }, false)).toMatch(/ativo/);
    });

    it('limites de tamanho', () => {
      expect(
        problemaNoConhecimento({ ...valido, titulo: 'x'.repeat(81) }, true),
      ).toMatch(/80/);
      expect(
        problemaNoConhecimento({ ...valido, conteudo: 'x'.repeat(1501) }, true),
      ).toMatch(/1500/);
      expect(
        problemaNoConhecimento(
          { ...valido, palavrasChave: Array.from({ length: 16 }, () => 'a') },
          true,
        ),
      ).toMatch(/15 palavras/);
    });

    it('palavras-chave limpas: minusculas, sem acento, sem repetida', () => {
      expect(limparPalavrasChave([' Cartão ', 'cartao', 'PIX', ''])).toEqual([
        'cartao',
        'pix',
      ]);
    });
  });
});
