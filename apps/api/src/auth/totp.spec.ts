import {
  codigoTotp,
  conferirTotp,
  deBase32,
  gerarCodigosDeRecuperacao,
  gerarSegredoTotp,
  normalizarCodigoDeRecuperacao,
  paraBase32,
  PASSO_SEGUNDOS,
  QUANTIDADE_CODIGOS_RECUPERACAO,
  uriOtpauth,
} from './totp';

/**
 * Segredo dos vetores de teste do RFC 6238 ("12345678901234567890" em ASCII).
 * Os codigos esperados abaixo sao os do proprio RFC, truncados para 6 digitos —
 * e o que prova que a implementacao interopera com qualquer app autenticador.
 */
const SEGREDO_RFC = paraBase32(Buffer.from('12345678901234567890'));

describe('TOTP (ETP15)', () => {
  describe('base32', () => {
    it('vai e volta sem perder bytes', () => {
      const dados = Buffer.from('12345678901234567890');

      expect(deBase32(paraBase32(dados))).toEqual(dados);
    });

    it('le segredo com espaco, hifen e caixa baixa', () => {
      expect(deBase32('gezd gnbv-gy3t qojq')).toEqual(deBase32('GEZDGNBVGY3TQOJQ'));
    });

    it('recusa caractere fora do alfabeto', () => {
      expect(() => deBase32('GEZD1')).toThrow(/invalido/);
    });
  });

  describe('vetores do RFC 6238', () => {
    it.each([
      [59, '287082'],
      [1111111109, '081804'],
      [1234567890, '005924'],
      [2000000000, '279037'],
    ])('T=%i devolve %s', (segundos, esperado) => {
      expect(codigoTotp(SEGREDO_RFC, new Date(segundos * 1000))).toBe(esperado);
    });
  });

  describe('conferencia', () => {
    const agora = new Date('2026-08-19T12:00:00.000Z');

    it('aceita o codigo do momento', () => {
      expect(conferirTotp(SEGREDO_RFC, codigoTotp(SEGREDO_RFC, agora), agora)).toBe(
        true,
      );
    });

    it('aceita um passo de atraso (relogio do celular fora de sincronia)', () => {
      const anterior = new Date(agora.getTime() - PASSO_SEGUNDOS * 1000);

      expect(
        conferirTotp(SEGREDO_RFC, codigoTotp(SEGREDO_RFC, anterior), agora),
      ).toBe(true);
    });

    it('recusa codigo de dois passos atras', () => {
      const antigo = new Date(agora.getTime() - PASSO_SEGUNDOS * 2 * 1000);

      expect(
        conferirTotp(SEGREDO_RFC, codigoTotp(SEGREDO_RFC, antigo), agora),
      ).toBe(false);
    });

    it('recusa o que nem parece codigo', () => {
      expect(conferirTotp(SEGREDO_RFC, '', agora)).toBe(false);
      expect(conferirTotp(SEGREDO_RFC, '12345', agora)).toBe(false);
      expect(conferirTotp(SEGREDO_RFC, 'abcdef', agora)).toBe(false);
    });

    it('ignora espaco digitado no meio do codigo', () => {
      const codigo = codigoTotp(SEGREDO_RFC, agora);
      const comEspaco = `${codigo.slice(0, 3)} ${codigo.slice(3)}`;

      expect(conferirTotp(SEGREDO_RFC, comEspaco, agora)).toBe(true);
    });
  });

  describe('segredo e URI', () => {
    it('gera 20 bytes, o tamanho que os apps esperam', () => {
      expect(deBase32(gerarSegredoTotp())).toHaveLength(20);
    });

    it('monta a URI com emissor no rotulo e no parametro', () => {
      const uri = uriOtpauth('Clinica Modelo', 'admin@clinica.local', 'ABC234');

      expect(uri.startsWith('otpauth://totp/')).toBe(true);
      expect(uri).toContain(encodeURIComponent('Clinica Modelo:admin@clinica.local'));
      expect(uri).toContain('issuer=Clinica+Modelo');
      expect(uri).toContain('secret=ABC234');
      expect(uri).toContain('digits=6');
    });
  });

  describe('codigos de recuperacao', () => {
    it('gera a quantidade combinada, todos distintos', () => {
      const codigos = gerarCodigosDeRecuperacao();

      expect(codigos).toHaveLength(QUANTIDADE_CODIGOS_RECUPERACAO);
      expect(new Set(codigos).size).toBe(QUANTIDADE_CODIGOS_RECUPERACAO);
      expect(codigos.every((codigo) => /^[A-Z2-7]{4}-[A-Z2-7]{4}$/.test(codigo))).toBe(
        true,
      );
    });

    it('normaliza o que o usuario digita', () => {
      expect(normalizarCodigoDeRecuperacao(' abcd-2345 ')).toBe('ABCD2345');
    });
  });
});
