import {
  assinarPayload,
  compararEmTempoConstante,
  verificarAssinatura,
} from './assinatura';

const SEGREDO = 'segredo-do-app-da-meta';
const CORPO = Buffer.from(JSON.stringify({ object: 'whatsapp_business_account' }));

describe('assinatura do webhook', () => {
  it('aceita o corpo assinado com o mesmo segredo', () => {
    const assinatura = assinarPayload(CORPO, SEGREDO);

    expect(assinatura.startsWith('sha256=')).toBe(true);
    expect(verificarAssinatura(CORPO, assinatura, SEGREDO)).toBe(true);
  });

  it('recusa assinatura gerada com outro segredo', () => {
    const assinatura = assinarPayload(CORPO, 'outro-segredo');

    expect(verificarAssinatura(CORPO, assinatura, SEGREDO)).toBe(false);
  });

  it('recusa quando o corpo foi alterado depois de assinado', () => {
    const assinatura = assinarPayload(CORPO, SEGREDO);
    const adulterado = Buffer.from(
      JSON.stringify({ object: 'adulterado' }),
    );

    expect(verificarAssinatura(adulterado, assinatura, SEGREDO)).toBe(false);
  });

  it('recusa corpo reserializado, ainda que equivalente como JSON', () => {
    // Este e o motivo de a verificacao usar o corpo cru: mesmo objeto, bytes
    // diferentes, HMAC diferente.
    const assinatura = assinarPayload(CORPO, SEGREDO);
    const reserializado = Buffer.from(
      JSON.stringify(JSON.parse(CORPO.toString()), null, 2),
    );

    expect(verificarAssinatura(reserializado, assinatura, SEGREDO)).toBe(false);
  });

  it('recusa header ausente, sem prefixo ou vazio', () => {
    expect(verificarAssinatura(CORPO, undefined, SEGREDO)).toBe(false);
    expect(verificarAssinatura(CORPO, '', SEGREDO)).toBe(false);
    expect(
      verificarAssinatura(CORPO, assinarPayload(CORPO, SEGREDO).slice(7), SEGREDO),
    ).toBe(false);
  });

  it('recusa quando nao ha segredo configurado, mesmo com header valido', () => {
    expect(verificarAssinatura(CORPO, assinarPayload(CORPO, ''), '')).toBe(false);
  });

  it('recusa quando o corpo cru nao chegou', () => {
    expect(
      verificarAssinatura(undefined, assinarPayload(CORPO, SEGREDO), SEGREDO),
    ).toBe(false);
  });

  it('compara strings de tamanhos diferentes sem lancar', () => {
    expect(compararEmTempoConstante('abc', 'abcd')).toBe(false);
    expect(compararEmTempoConstante('abc', 'abc')).toBe(true);
  });
});
