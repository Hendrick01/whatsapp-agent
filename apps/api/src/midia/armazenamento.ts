/**
 * Regras de armazenamento da midia recebida (Fase 15 / ETP16).
 *
 * Puro: decidir onde um arquivo mora, se o tipo e aceito e como ele se chama ao
 * baixar nao depende de disco nem de rede — e e a parte onde um descuido vira
 * path traversal.
 */
import { extname, resolve, sep } from 'node:path';

/**
 * Tipos que o WhatsApp entrega. A lista e fechada de proposito: o arquivo vem de
 * fora, e servir de volta qualquer coisa que chegue transforma o painel em
 * hospedagem de conteudo arbitrario.
 */
const EXTENSAO_POR_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'audio/aac': '.aac',
  'audio/mp4': '.m4a',
  'audio/mpeg': '.mp3',
  'audio/amr': '.amr',
  'audio/ogg': '.ogg',
  'video/mp4': '.mp4',
  'video/3gpp': '.3gp',
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    '.docx',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'text/plain': '.txt',
};

/** O `mime` da Meta as vezes vem com parametros: `audio/ogg; codecs=opus`. */
export function normalizarMime(mime: string | null | undefined): string {
  return (mime ?? '').split(';')[0].trim().toLowerCase();
}

export function ehMimePermitido(mime: string | null | undefined): boolean {
  return normalizarMime(mime) in EXTENSAO_POR_MIME;
}

export function extensaoDe(mime: string | null | undefined): string {
  return EXTENSAO_POR_MIME[normalizarMime(mime)] ?? '.bin';
}

/**
 * Caminho relativo do arquivo dentro da pasta de midia.
 *
 * A clinica vem primeiro porque o dia em que isto virar SaaS o dado de cada uma
 * precisa ser separavel (e apagavel) sem varrer o disco inteiro; o ano-mes
 * depois porque pasta com dezenas de milhares de arquivos fica lenta ate para
 * `ls`.
 *
 * O nome e sorteado, nunca o que o paciente mandou: nome de arquivo vindo de
 * fora e o caminho classico para escrever onde nao devia.
 */
export function caminhoRelativo(
  clinicaId: string,
  id: string,
  mime: string | null | undefined,
  agora: Date = new Date(),
): string {
  const ano = agora.getUTCFullYear();
  const mes = String(agora.getUTCMonth() + 1).padStart(2, '0');

  return `${clinicaId}/${ano}-${mes}/${id}${extensaoDe(mime)}`;
}

/**
 * Garante que o caminho gravado no banco continua apontando para dentro da
 * pasta de midia. Segunda barreira: o valor e gerado por nos, mas um banco
 * adulterado nao pode virar leitura de arquivo do sistema.
 */
export function dentroDaPasta(base: string, relativo: string): boolean {
  const raiz = resolve(base);
  const alvo = resolve(raiz, relativo);

  return alvo === raiz || alvo.startsWith(raiz + sep);
}

/**
 * Caracteres que nao podem ir para um cabecalho HTTP nem para o disco: os de
 * controle (quebrariam o cabecalho), aspas e os separadores de caminho.
 */
// eslint-disable-next-line no-control-regex
const PROIBIDOS_NO_NOME = /[\u0000-\u001f\u007f"*/:<>?\\|]/g;

/**
 * Nome que o atendente ve ao baixar. Mantem o nome original quando ele existe e
 * e inofensivo; senao inventa um a partir do tipo.
 */
export function nomeParaDownload(
  nome: string | null | undefined,
  mime: string | null | undefined,
  id: string,
): string {
  const limpo = (nome ?? '').replace(PROIBIDOS_NO_NOME, '').trim().slice(0, 120);

  if (limpo && extname(limpo)) {
    return limpo;
  }

  return `${limpo || `arquivo-${id.slice(0, 8)}`}${extensaoDe(mime)}`;
}
