import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * TOTP (RFC 6238) para o 2FA da ETP15.
 *
 * Escrito aqui em vez de instalado: sao ~60 linhas de HMAC e base32, o
 * algoritmo esta congelado desde 2011, e uma dependencia a mais no caminho do
 * login e superficie de ataque que o projeto nao precisa. Mesma linha das
 * decisoes da Fase 12 (som sintetizado) e da Fase 13 (barras em CSS).
 *
 * Parametros: SHA-1, 6 digitos, passo de 30s — nao por serem os melhores, mas
 * por serem os unicos que todo app autenticador (Google, Microsoft, Authy,
 * 1Password) le sem configuracao manual.
 */

const ALFABETO_BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const DIGITOS = 6;
export const PASSO_SEGUNDOS = 30;

/**
 * Quantos passos de 30s para tras e para frente ainda valem. Um passo cobre o
 * relogio do celular fora de sincronia e o tempo entre ler e digitar; mais que
 * isso comeca a alargar demais a janela de um codigo roubado.
 */
export const JANELA_PADRAO = 1;

export function paraBase32(dados: Buffer): string {
  let bits = 0;
  let valor = 0;
  let saida = '';

  for (const byte of dados) {
    valor = (valor << 8) | byte;
    bits += 8;

    while (bits >= 5) {
      saida += ALFABETO_BASE32[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    saida += ALFABETO_BASE32[(valor << (5 - bits)) & 31];
  }

  return saida;
}

export function deBase32(texto: string): Buffer {
  const limpo = texto.toUpperCase().replace(/[=\s-]/g, '');
  let bits = 0;
  let valor = 0;
  const bytes: number[] = [];

  for (const caractere of limpo) {
    const indice = ALFABETO_BASE32.indexOf(caractere);

    if (indice === -1) {
      throw new Error(`Segredo TOTP invalido: caractere "${caractere}"`);
    }

    valor = (valor << 5) | indice;
    bits += 5;

    if (bits >= 8) {
      bytes.push((valor >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

/** 20 bytes = o tamanho do bloco do SHA-1, o que os apps esperam. */
export function gerarSegredoTotp(): string {
  return paraBase32(randomBytes(20));
}

export function codigoTotp(
  segredo: string,
  instante: Date = new Date(),
  passo = 0,
): string {
  const contador =
    Math.floor(instante.getTime() / 1000 / PASSO_SEGUNDOS) + passo;

  const buffer = Buffer.alloc(8);
  buffer.writeBigInt64BE(BigInt(contador));

  const hmac = createHmac('sha1', deBase32(segredo)).update(buffer).digest();
  // Truncagem dinamica do RFC 4226: o ultimo nibble diz de onde ler os 4 bytes.
  const deslocamento = hmac[hmac.length - 1] & 0x0f;
  const binario =
    ((hmac[deslocamento] & 0x7f) << 24) |
    (hmac[deslocamento + 1] << 16) |
    (hmac[deslocamento + 2] << 8) |
    hmac[deslocamento + 3];

  return (binario % 10 ** DIGITOS).toString().padStart(DIGITOS, '0');
}

/**
 * Confere o codigo aceitando a janela de tolerancia. A comparacao e em tempo
 * constante: com 6 digitos e uma janela de 90s, vazar o tempo de comparacao
 * ajudaria mais do que parece.
 */
export function conferirTotp(
  segredo: string,
  codigo: string,
  instante: Date = new Date(),
  janela = JANELA_PADRAO,
): boolean {
  const informado = codigo.replace(/\s/g, '');

  if (!/^\d{6}$/.test(informado)) {
    return false;
  }

  const alvo = Buffer.from(informado);

  for (let passo = -janela; passo <= janela; passo += 1) {
    const esperado = Buffer.from(codigoTotp(segredo, instante, passo));

    if (esperado.length === alvo.length && timingSafeEqual(esperado, alvo)) {
      return true;
    }
  }

  return false;
}

/**
 * URI que vira o QR code do app autenticador. O emissor aparece duas vezes de
 * proposito (no rotulo e no parametro): e o que faz os apps agruparem a conta
 * pela clinica em vez de mostrarem so o e-mail.
 */
export function uriOtpauth(
  emissor: string,
  conta: string,
  segredo: string,
): string {
  const rotulo = encodeURIComponent(`${emissor}:${conta}`);
  const parametros = new URLSearchParams({
    secret: segredo,
    issuer: emissor,
    algorithm: 'SHA1',
    digits: String(DIGITOS),
    period: String(PASSO_SEGUNDOS),
  });

  return `otpauth://totp/${rotulo}?${parametros.toString()}`;
}

export const QUANTIDADE_CODIGOS_RECUPERACAO = 10;

/**
 * Codigos de uso unico para quem perdeu o celular. Sem eles, um gestor com 2FA
 * obrigatorio e celular trocado ficaria dependente de acesso ao banco para
 * voltar a entrar — que e exatamente o acesso que esta fase quer eliminar.
 */
export function gerarCodigosDeRecuperacao(
  quantidade = QUANTIDADE_CODIGOS_RECUPERACAO,
): string[] {
  return Array.from({ length: quantidade }, () => {
    const bruto = paraBase32(randomBytes(6)).slice(0, 8);

    return `${bruto.slice(0, 4)}-${bruto.slice(4)}`;
  });
}

export function normalizarCodigoDeRecuperacao(codigo: string): string {
  return codigo.toUpperCase().replace(/[\s-]/g, '');
}
