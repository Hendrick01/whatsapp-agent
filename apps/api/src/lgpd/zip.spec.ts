import { randomBytes } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { cabeNoZip, crc32, dataDoZip, gerarZip } from './zip';

async function juntar(partes: AsyncGenerator<Buffer>): Promise<Buffer> {
  const lista: Buffer[] = [];

  for await (const parte of partes) {
    lista.push(parte);
  }

  return Buffer.concat(lista);
}

/** Leitor minimo, pelo diretorio central, como fazem os descompactadores. */
function ler(zip: Buffer) {
  const fim = zip.length - 22;
  expect(zip.readUInt32LE(fim)).toBe(0x06054b50);
  const total = zip.readUInt16LE(fim + 10);
  let central = zip.readUInt32LE(fim + 16);
  const arquivos: Array<{ nome: string; metodo: number; conteudo: Buffer; crc: number }> = [];

  for (let i = 0; i < total; i++) {
    expect(zip.readUInt32LE(central)).toBe(0x02014b50);
    const metodo = zip.readUInt16LE(central + 10);
    const crc = zip.readUInt32LE(central + 16);
    const compactado = zip.readUInt32LE(central + 20);
    const tamanhoDoNome = zip.readUInt16LE(central + 28);
    const local = zip.readUInt32LE(central + 42);
    const nome = zip.subarray(central + 46, central + 46 + tamanhoDoNome).toString('utf8');

    expect(zip.readUInt32LE(local)).toBe(0x04034b50);
    const inicio = local + 30 + zip.readUInt16LE(local + 26);
    const dados = zip.subarray(inicio, inicio + compactado);

    arquivos.push({
      nome,
      metodo,
      crc,
      conteudo: metodo === 8 ? inflateRawSync(dados) : Buffer.from(dados),
    });
    central += 46 + tamanhoDoNome;
  }

  return arquivos;
}

describe('zip da copia dos dados (Lote 11)', () => {
  it('crc32 bate com o valor conhecido', () => {
    expect(crc32(Buffer.from('hello'))).toBe(0x3610a686);
    expect(crc32(Buffer.alloc(0))).toBe(0);
  });

  it('data e hora vao como o relogio da empresa marcava', () => {
    // 13:04:10 UTC = 10:04:10 em Sao Paulo, 01/11/2026.
    const { hora, dia } = dataDoZip(new Date('2026-11-01T13:04:10Z'), 'America/Sao_Paulo');

    expect(hora).toBe((10 << 11) | (4 << 5) | 5);
    expect(dia).toBe(((2026 - 1980) << 9) | (11 << 5) | 1);
  });

  it('texto vai comprimido, midia ja comprimida vai guardada, e nome com acento fica certo', async () => {
    const midia = randomBytes(4096);
    const zip = await juntar(
      gerarZip(
        [
          { nome: 'declaracao.html', conteudo: Buffer.from('<p>Olá</p>'.repeat(200)) },
          { nome: 'arquivos/2026-11-01-ação.jpg', conteudo: async () => midia },
        ],
        dataDoZip(new Date('2026-12-10T12:00:00Z'), 'America/Sao_Paulo'),
      ),
    );

    const [html, foto] = ler(zip);

    expect(html.nome).toBe('declaracao.html');
    expect(html.metodo).toBe(8);
    expect(html.conteudo.toString('utf8')).toBe('<p>Olá</p>'.repeat(200));
    expect(html.crc).toBe(crc32(html.conteudo));

    expect(foto.nome).toBe('arquivos/2026-11-01-ação.jpg');
    expect(foto.metodo).toBe(0);
    expect(foto.conteudo.equals(midia)).toBe(true);
  });

  it('arquivo que sumiu do disco fica de fora sem quebrar o resto', async () => {
    const zip = await juntar(
      gerarZip(
        [
          { nome: 'sumiu.jpg', conteudo: async () => null },
          { nome: 'dados.json', conteudo: Buffer.from('{}') },
        ],
        { hora: 0, dia: 33 },
      ),
    );

    expect(ler(zip).map((arquivo) => arquivo.nome)).toEqual(['dados.json']);
  });

  it('recusa antes de comecar o que nao cabe sem ZIP64', () => {
    expect(cabeNoZip(10, 50 * 1024 * 1024)).toBe(true);
    expect(cabeNoZip(70_000, 10)).toBe(false);
    expect(cabeNoZip(10, 4 * 1024 ** 3)).toBe(false);
  });
});
