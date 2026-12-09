/**
 * Regras do arquivo que o atendente manda ao paciente (Lote 2, item 12 do
 * comparativo com o guia).
 *
 * Puro, como `armazenamento.ts`: decidir se o arquivo pode sair, como a Meta o
 * chama e se o conteudo e mesmo o que o tipo diz nao depende de disco nem de
 * rede.
 */
import { TipoMensagem } from '@prisma/client';
import { normalizarMime } from './armazenamento';

/** O que o multer entrega do upload (sem depender dos tipos dele). */
export interface ArquivoDoUpload {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
  size: number;
}

/** Teto da legenda na Cloud API. */
export const LEGENDA_MAXIMA = 1024;

/** Como a Cloud API chama cada tipo no campo `type` da mensagem. */
export type TipoDeMidiaNaMeta = 'image' | 'audio' | 'video' | 'document';

export interface RegraDeEnvio {
  tipoNaMeta: TipoDeMidiaNaMeta;
  tipoMensagem: TipoMensagem;
  /** Teto da propria Meta para o tipo. */
  limiteBytes: number;
  /** Audio nao leva legenda na Cloud API. */
  aceitaLegenda: boolean;
}

const MB = 1024 * 1024;

const IMAGEM: RegraDeEnvio = {
  tipoNaMeta: 'image',
  tipoMensagem: TipoMensagem.IMAGEM,
  limiteBytes: 5 * MB,
  aceitaLegenda: true,
};
const AUDIO: RegraDeEnvio = {
  tipoNaMeta: 'audio',
  tipoMensagem: TipoMensagem.AUDIO,
  limiteBytes: 16 * MB,
  aceitaLegenda: false,
};
const VIDEO: RegraDeEnvio = {
  tipoNaMeta: 'video',
  tipoMensagem: TipoMensagem.VIDEO,
  limiteBytes: 16 * MB,
  aceitaLegenda: true,
};
const DOCUMENTO: RegraDeEnvio = {
  tipoNaMeta: 'document',
  tipoMensagem: TipoMensagem.DOCUMENTO,
  limiteBytes: 100 * MB,
  aceitaLegenda: true,
};

/**
 * Lista fechada, e menor que a do recebimento: webp sai como figurinha e gif
 * nao e imagem para a Meta. Fica de fora o que a Meta recusaria ou mostraria
 * diferente do que o atendente escolheu.
 */
const REGRAS: Record<string, RegraDeEnvio> = {
  'image/jpeg': IMAGEM,
  'image/png': IMAGEM,
  'audio/aac': AUDIO,
  'audio/mp4': AUDIO,
  'audio/mpeg': AUDIO,
  'audio/amr': AUDIO,
  'audio/ogg': AUDIO,
  'video/mp4': VIDEO,
  'video/3gpp': VIDEO,
  'application/pdf': DOCUMENTO,
  'application/msword': DOCUMENTO,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    DOCUMENTO,
  'application/vnd.ms-excel': DOCUMENTO,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
    DOCUMENTO,
  'text/plain': DOCUMENTO,
};

/** O upload passa pela memoria da API: o teto fica no do video da Meta. */
export const TAMANHO_MAXIMO_DO_ENVIO = 16 * MB;

export const MIMES_DE_ENVIO = Object.keys(REGRAS);

export function regraDeEnvio(
  mime: string | null | undefined,
): RegraDeEnvio | undefined {
  return REGRAS[normalizarMime(mime)];
}

const comeca = (conteudo: Buffer, ...bytes: number[]): boolean =>
  bytes.every((byte, indice) => conteudo[indice] === byte);

const texto = (conteudo: Buffer, inicio: number, esperado: string): boolean =>
  conteudo.subarray(inicio, inicio + esperado.length).toString('latin1') ===
  esperado;

/**
 * O tipo declarado bate com os primeiros bytes?
 *
 * O `Content-Type` da parte do upload e o navegador quem diz, a partir da
 * extensao. O arquivo volta a ser servido pelo painel com esse tipo, entao um
 * HTML chamado `foto.png` nao pode entrar como imagem. Texto puro nao tem
 * assinatura: basta nao ter byte nulo, que e o que denuncia binario.
 */
export function conteudoConfere(
  conteudo: Buffer,
  mime: string | null | undefined,
): boolean {
  switch (normalizarMime(mime)) {
    case 'image/jpeg':
      return comeca(conteudo, 0xff, 0xd8, 0xff);
    case 'image/png':
      return comeca(conteudo, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case 'application/pdf':
      return texto(conteudo, 0, '%PDF-');
    case 'audio/ogg':
      return texto(conteudo, 0, 'OggS');
    case 'audio/amr':
      return texto(conteudo, 0, '#!AMR');
    case 'audio/mpeg':
      // Com etiqueta ID3, ou direto no quadro (sincronia de 11 bits).
      return (
        texto(conteudo, 0, 'ID3') ||
        (conteudo[0] === 0xff && (conteudo[1] & 0xe0) === 0xe0)
      );
    case 'audio/aac':
      // ADTS: sincronia de 12 bits.
      return conteudo[0] === 0xff && (conteudo[1] & 0xf0) === 0xf0;
    case 'audio/mp4':
    case 'video/mp4':
    case 'video/3gpp':
      // Familia ISO: a caixa `ftyp` vem logo depois do tamanho.
      return texto(conteudo, 4, 'ftyp');
    case 'application/msword':
    case 'application/vnd.ms-excel':
      // Formato composto do Office antigo.
      return comeca(conteudo, 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
      // Office novo e um zip.
      return comeca(conteudo, 0x50, 0x4b, 0x03, 0x04);
    case 'text/plain':
      return !conteudo.subarray(0, 8192).includes(0);
    default:
      return false;
  }
}

/**
 * Nome do arquivo como o navegador mandou. O multer le o nome em latin1, e o
 * navegador manda UTF-8: "orçamento.pdf" chegaria "orÃ§amento.pdf". Converte
 * so quando a conversao da um UTF-8 valido; senao o nome ja estava certo.
 */
export function nomeDoUpload(original: string): string {
  const convertido = Buffer.from(original, 'latin1').toString('utf8');

  return convertido.includes('�') ? original : convertido;
}
