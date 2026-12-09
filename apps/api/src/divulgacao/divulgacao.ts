/**
 * Divulgação (Lote 3, item 25 do comparativo): QR do número da clínica e do
 * canal do WhatsApp.
 *
 * O canal é criado no próprio app (Atualizações → Canais): a Cloud API não
 * cria nem publica nele. Aqui só entra o link, para virar QR. A diferença
 * pesa no custo: seguir o canal é grátis, e oferta por modelo de marketing
 * sai por volta de R$ 0,32 por pessoa.
 */

export const MENSAGEM_MAXIMA = 200;

const LINK_DO_NUMERO = /^https:\/\/wa\.me\/(\d{10,15})(\?text=[^\s]*)?$/;
const LINK_DO_CANAL =
  /^https:\/\/(www\.)?whatsapp\.com\/channel\/[A-Za-z0-9]{10,40}$/;

/** wa.me com a mensagem que já vem escrita no celular de quem lê o QR. */
export function linkDoNumero(numero: string, mensagem = ''): string {
  const digitos = numero.replace(/\D/g, '');
  const texto = mensagem.trim();

  return texto
    ? `https://wa.me/${digitos}?text=${encodeURIComponent(texto)}`
    : `https://wa.me/${digitos}`;
}

/**
 * Só vira QR link do WhatsApp: o do número (wa.me) ou o de um canal. Devolve
 * o motivo da recusa, ou `null`.
 */
export function problemaNoLink(url: string): string | null {
  if (LINK_DO_CANAL.test(url)) return null;

  const numero = LINK_DO_NUMERO.exec(url);

  if (!numero) {
    return 'Use o link do número (https://wa.me/...) ou o de um canal (https://whatsapp.com/channel/...)';
  }

  const texto = numero[2]?.slice('?text='.length) ?? '';

  try {
    if (decodeURIComponent(texto).length > MENSAGEM_MAXIMA) {
      return `A mensagem pronta passa de ${MENSAGEM_MAXIMA} caracteres`;
    }
  } catch {
    return 'A mensagem do link está mal codificada';
  }

  return null;
}
