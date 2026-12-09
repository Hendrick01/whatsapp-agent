/**
 * Nome do atendente no comeco da mensagem (Lote 2, item 8 do comparativo com
 * o guia de plataforma de atendimento).
 *
 * Do lado do paciente, toda mensagem sai do mesmo numero: sem o nome, ele nao
 * sabe se fala com o bot, com a recepcionista de ontem ou com outra pessoa.
 * Com a chave `nomeDoAtendente` ligada, a mensagem vai como
 *
 *   *Ana:*
 *   Bom dia! Ja vejo seu horario.
 *
 * (o asterisco e negrito no WhatsApp). O envio de midia pelo atendente (item
 * 12) usa a mesma funcao na legenda.
 */

/** Caracteres de formatacao do WhatsApp: no nome, quebrariam o negrito. */
const FORMATACAO = /[*_~`]/g;

export function primeiroNomeDoAtendente(
  nome: string | null | undefined,
): string {
  return (nome ?? '').replace(FORMATACAO, '').trim().split(/\s+/)[0] ?? '';
}

export function assinar(
  texto: string,
  nomeDoAtendente: string | null | undefined,
): string {
  const nome = primeiroNomeDoAtendente(nomeDoAtendente);

  if (nome === '') {
    return texto;
  }

  const prefixo = `*${nome}:*`;

  // Quem ja escreveu a assinatura na mao (ou colou uma mensagem assinada) nao
  // recebe outra por cima.
  if (texto.trimStart().startsWith(prefixo)) {
    return texto;
  }

  return `${prefixo}\n${texto}`;
}
