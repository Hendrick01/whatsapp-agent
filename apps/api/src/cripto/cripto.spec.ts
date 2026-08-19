import {
  cifrar,
  comparaSegredos,
  decifrar,
  ehCifrado,
  ErroDeChaveDeCripto,
  ErroDeDecifragem,
  lerChave,
  PREFIXO_CIFRADO,
} from './cripto';

const CHAVE = lerChave('ZGVzZW52b2x2aW1lbnRvLWNoYXZlLWxvY2FsLTMyYnk=');

describe('cripto em repouso (ETP15)', () => {
  describe('lerChave', () => {
    it('aceita 32 bytes em base64', () => {
      expect(CHAVE).toHaveLength(32);
    });

    it('aceita 32 bytes em hex', () => {
      expect(lerChave('a'.repeat(64))).toHaveLength(32);
    });

    it('recusa chave curta em vez de derivar uma', () => {
      expect(() => lerChave('senha123')).toThrow(ErroDeChaveDeCripto);
    });

    it('recusa chave vazia com instrucao de como gerar', () => {
      expect(() => lerChave('  ')).toThrow(/openssl rand -base64 32/);
    });
  });

  describe('cifrar e decifrar', () => {
    it('devolve o texto original', () => {
      const texto = 'Maria das Dores — dor no siso 😬';

      expect(decifrar(cifrar(texto, CHAVE), CHAVE)).toBe(texto);
    });

    it('marca o valor com o prefixo versionado', () => {
      expect(cifrar('x', CHAVE).startsWith(PREFIXO_CIFRADO)).toBe(true);
      expect(ehCifrado(cifrar('x', CHAVE))).toBe(true);
    });

    it('o mesmo texto cifra diferente a cada vez (IV aleatorio)', () => {
      expect(cifrar('Maria', CHAVE)).not.toBe(cifrar('Maria', CHAVE));
    });

    it('cifra texto vazio sem virar nulo', () => {
      expect(decifrar(cifrar('', CHAVE), CHAVE)).toBe('');
    });

    it('deixa passar valor gravado antes da fase, sem prefixo', () => {
      expect(decifrar('Maria em claro', CHAVE)).toBe('Maria em claro');
      expect(ehCifrado('Maria em claro')).toBe(false);
    });

    it('recusa valor adulterado em vez de devolver lixo', () => {
      const cifrado = cifrar('Maria', CHAVE);
      const adulterado = `${cifrado.slice(0, -2)}AA`;

      expect(() => decifrar(adulterado, CHAVE)).toThrow(ErroDeDecifragem);
    });

    it('recusa leitura com outra chave', () => {
      const outra = lerChave('b'.repeat(64));

      expect(() => decifrar(cifrar('Maria', CHAVE), outra)).toThrow(
        ErroDeDecifragem,
      );
    });

    it('recusa formato quebrado', () => {
      expect(() => decifrar(`${PREFIXO_CIFRADO}abc`, CHAVE)).toThrow(
        ErroDeDecifragem,
      );
    });
  });

  describe('comparaSegredos', () => {
    it('compara iguais e diferentes sem estourar em tamanhos distintos', () => {
      expect(comparaSegredos('abc', 'abc')).toBe(true);
      expect(comparaSegredos('abc', 'abd')).toBe(false);
      expect(comparaSegredos('abc', 'abcd')).toBe(false);
    });
  });
});
