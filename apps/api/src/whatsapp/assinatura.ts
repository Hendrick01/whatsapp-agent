import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Assinatura do webhook da Meta (ETP5).
 *
 * A Meta assina o corpo da requisicao com HMAC-SHA256 usando o App Secret e
 * manda o resultado no header `X-Hub-Signature-256`. Sem essa verificacao
 * qualquer um poderia forjar uma mensagem de paciente — inclusive disparar
 * automacoes em nome da clinica.
 *
 * A conferencia usa o corpo **cru** da requisicao: reserializar o JSON muda
 * espacos e ordem de chaves e quebra o HMAC.
 */
export const HEADER_ASSINATURA = 'x-hub-signature-256';

const PREFIXO = 'sha256=';

/** Assina um corpo. Usado pelo simulador de webhook e pelos testes. */
export function assinarPayload(
  corpo: Buffer | string,
  appSecret: string,
): string {
  return PREFIXO + createHmac('sha256', appSecret).update(corpo).digest('hex');
}

/**
 * Compara duas strings em tempo constante. Comparar assinatura com `===`
 * vazaria, pelo tempo de resposta, quantos bytes iniciais o atacante acertou.
 */
export function compararEmTempoConstante(a: string, b: string): boolean {
  const bufferA = Buffer.from(a, 'utf8');
  const bufferB = Buffer.from(b, 'utf8');

  // timingSafeEqual exige tamanhos iguais; o tamanho em si nao e segredo.
  if (bufferA.length !== bufferB.length) {
    return false;
  }

  return timingSafeEqual(bufferA, bufferB);
}

export function verificarAssinatura(
  corpoCru: Buffer | string | undefined,
  assinaturaRecebida: string | undefined,
  appSecret: string,
): boolean {
  if (!appSecret || !assinaturaRecebida || corpoCru === undefined) {
    return false;
  }

  if (!assinaturaRecebida.startsWith(PREFIXO)) {
    return false;
  }

  return compararEmTempoConstante(
    assinarPayload(corpoCru, appSecret),
    assinaturaRecebida,
  );
}
