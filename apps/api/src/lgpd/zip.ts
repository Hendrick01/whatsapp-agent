import { deflateRawSync } from 'node:zlib';

/**
 * Arquivo .zip minimo para a copia dos dados do titular (Lote 11), sem
 * dependencia nova: deflate do proprio Node e CRC-32 por tabela (o
 * `zlib.crc32` so existe a partir do Node 20.15).
 *
 * Gera o .zip em partes, um arquivo por vez: so um arquivo de midia fica na
 * memoria de cada vez, e a resposta HTTP comeca antes de o ultimo ser lido.
 * Sem ZIP64: ate 65.535 arquivos e 4 GiB, muito acima do que um cliente
 * junta (a midia tem limite por arquivo); quem passar disso recebe erro
 * antes de o download comecar, em `cabeNoZip`.
 */

export interface EntradaDoZip {
  /** Caminho dentro do .zip, com `/`. */
  nome: string;
  /** Conteudo, ou como le-lo na hora; `null` pula a entrada (arquivo sumiu). */
  conteudo: Buffer | (() => Promise<Buffer | null>);
}

const LIMITE = 0xffffffff;
const MAXIMO_DE_ENTRADAS = 0xffff;
/** Bit 11: nome em UTF-8, para acentos aparecerem certos ao abrir. */
const NOME_EM_UTF8 = 0x0800;

const TABELA_CRC = (() => {
  const tabela = new Uint32Array(256);

  for (let n = 0; n < 256; n++) {
    let c = n;

    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }

    tabela[n] = c >>> 0;
  }

  return tabela;
})();

export function crc32(dados: Buffer): number {
  let crc = 0xffffffff;

  for (const byte of dados) {
    crc = TABELA_CRC[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }

  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Data e hora no formato do MS-DOS, que o .zip usa, sem fuso: vao como o
 * relogio da empresa marcava, que e o que a pessoa ve ao abrir.
 */
export function dataDoZip(data: Date, fuso: string): { hora: number; dia: number } {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: fuso,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hourCycle: 'h23',
    })
      .formatToParts(data)
      .map((parte) => [parte.type, Number(parte.value)]),
  ) as Record<string, number>;

  return {
    hora: (partes.hour << 11) | (partes.minute << 5) | Math.floor(partes.second / 2),
    dia: ((partes.year - 1980) << 9) | (partes.month << 5) | partes.day,
  };
}

/** Confere, antes de comecar, que tudo cabe num .zip sem ZIP64. */
export function cabeNoZip(entradas: number, bytes: number): boolean {
  // Folga para cabecalhos e para o deflate, que pode crescer um pouco.
  return entradas <= MAXIMO_DE_ENTRADAS && bytes < LIMITE * 0.9;
}

interface Registro {
  nome: Buffer;
  crc: number;
  metodo: number;
  compactado: number;
  original: number;
  posicao: number;
}

export async function* gerarZip(
  entradas: EntradaDoZip[],
  quando: { hora: number; dia: number },
): AsyncGenerator<Buffer> {
  const registros: Registro[] = [];
  let posicao = 0;

  for (const entrada of entradas) {
    const original =
      typeof entrada.conteudo === 'function'
        ? await entrada.conteudo()
        : entrada.conteudo;

    if (!original) {
      continue;
    }

    const compactado = deflateRawSync(original);
    // Foto e video ja vem comprimidos: se o deflate nao ganha, vai guardado.
    const guardar = compactado.length >= original.length;
    const dados = guardar ? original : compactado;
    const nome = Buffer.from(entrada.nome, 'utf8');
    const registro: Registro = {
      nome,
      crc: crc32(original),
      metodo: guardar ? 0 : 8,
      compactado: dados.length,
      original: original.length,
      posicao,
    };

    const cabecalho = Buffer.alloc(30);
    cabecalho.writeUInt32LE(0x04034b50, 0);
    cabecalho.writeUInt16LE(20, 4);
    cabecalho.writeUInt16LE(NOME_EM_UTF8, 6);
    cabecalho.writeUInt16LE(registro.metodo, 8);
    cabecalho.writeUInt16LE(quando.hora, 10);
    cabecalho.writeUInt16LE(quando.dia, 12);
    cabecalho.writeUInt32LE(registro.crc, 14);
    cabecalho.writeUInt32LE(registro.compactado, 18);
    cabecalho.writeUInt32LE(registro.original, 22);
    cabecalho.writeUInt16LE(nome.length, 26);
    cabecalho.writeUInt16LE(0, 28);

    posicao += cabecalho.length + nome.length + dados.length;

    if (posicao > LIMITE) {
      throw new Error('O .zip passaria de 4 GiB');
    }

    registros.push(registro);
    yield Buffer.concat([cabecalho, nome]);
    yield dados;
  }

  const central = registros.map((registro) => {
    const cabecalho = Buffer.alloc(46);
    cabecalho.writeUInt32LE(0x02014b50, 0);
    cabecalho.writeUInt16LE(20, 4);
    cabecalho.writeUInt16LE(20, 6);
    cabecalho.writeUInt16LE(NOME_EM_UTF8, 8);
    cabecalho.writeUInt16LE(registro.metodo, 10);
    cabecalho.writeUInt16LE(quando.hora, 12);
    cabecalho.writeUInt16LE(quando.dia, 14);
    cabecalho.writeUInt32LE(registro.crc, 16);
    cabecalho.writeUInt32LE(registro.compactado, 20);
    cabecalho.writeUInt32LE(registro.original, 24);
    cabecalho.writeUInt16LE(registro.nome.length, 28);
    // Extra, comentario, disco, atributos internos e externos: zero.
    cabecalho.writeUInt32LE(registro.posicao, 42);

    return Buffer.concat([cabecalho, registro.nome]);
  });
  const tamanhoDoCentral = central.reduce((total, parte) => total + parte.length, 0);

  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(registros.length, 8);
  fim.writeUInt16LE(registros.length, 10);
  fim.writeUInt32LE(tamanhoDoCentral, 12);
  fim.writeUInt32LE(posicao, 16);

  yield Buffer.concat([...central, fim]);
}
