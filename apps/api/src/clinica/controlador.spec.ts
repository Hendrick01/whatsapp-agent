import {
  contatoValido,
  controladorDa,
  documentoValido,
  formatarDocumento,
  normalizarDocumento,
} from './controlador';

describe('quem responde pelos dados (Lote 11)', () => {
  describe('documentoValido', () => {
    it('aceita CPF com ou sem pontuacao', () => {
      expect(documentoValido('529.982.247-25')).toBe(true);
      expect(documentoValido('52998224725')).toBe(true);
    });

    it('recusa CPF com digito errado ou repetido', () => {
      expect(documentoValido('529.982.247-26')).toBe(false);
      expect(documentoValido('111.111.111-11')).toBe(false);
    });

    it('aceita CNPJ numerico', () => {
      expect(documentoValido('11.222.333/0001-81')).toBe(true);
      expect(documentoValido('11.222.333/0001-82')).toBe(false);
    });

    it('aceita o CNPJ alfanumerico, inclusive digitado em minusculas', () => {
      // Exemplo da Receita Federal para o formato que vale desde jul/2026.
      expect(documentoValido('12.ABC.345/01DE-35')).toBe(true);
      expect(documentoValido('12.abc.345/01de-35')).toBe(true);
      expect(documentoValido('12.ABC.345/01DE-36')).toBe(false);
    });

    it('recusa o que nao tem tamanho de CPF nem de CNPJ', () => {
      expect(documentoValido('123')).toBe(false);
      expect(documentoValido('00.000.000/0000-00')).toBe(false);
      expect(documentoValido('12.ABC.345/01DE-3X')).toBe(false);
    });
  });

  it('normaliza e formata', () => {
    expect(normalizarDocumento(' 12.abc.345/01de-35 ')).toBe('12ABC34501DE35');
    expect(formatarDocumento('12ABC34501DE35')).toBe('12.ABC.345/01DE-35');
    expect(formatarDocumento('52998224725')).toBe('529.982.247-25');
  });

  describe('contatoValido', () => {
    it('aceita e-mail', () => {
      expect(contatoValido('privacidade@empresa.com.br')).toBe(true);
      expect(contatoValido('privacidade@empresa')).toBe(false);
    });

    it('aceita telefone com DDD, com ou sem mascara e +55', () => {
      expect(contatoValido('(11) 3333-4444')).toBe(true);
      expect(contatoValido('+55 11 99999-8888')).toBe(true);
      expect(contatoValido('3333-4444')).toBe(false);
      expect(contatoValido('fale com a Ana')).toBe(false);
    });
  });

  it('diz o que falta para a resposta ao titular sair completa', () => {
    expect(
      controladorDa({
        razaoSocial: 'Sorriso Centro Ltda',
        documento: '11222333000181',
        encarregadoNome: null,
        privacidadeContato: ' ',
      }),
    ).toEqual({
      razaoSocial: 'Sorriso Centro Ltda',
      documento: '11.222.333/0001-81',
      encarregadoNome: null,
      contato: ' ',
      faltando: ['encarregado', 'contato para pedidos de dados'],
    });
  });
});
