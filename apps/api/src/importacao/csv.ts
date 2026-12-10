/**
 * Leitor de CSV para a importacao de quem vem de outra plataforma (Lote 10,
 * item 24 do comparativo com o guia).
 *
 * O arquivo quase sempre passou pelo Excel em portugues, e isso decide tres
 * coisas que um leitor ingenuo erra:
 *
 *   - **Separador.** O Excel brasileiro salva com `;` (a virgula e o separador
 *     decimal); exportacoes de sistema costumam vir com `,`. O separador e o
 *     que mais aparece no cabecalho, fora de aspas.
 *   - **Codificacao.** "CSV (separado por virgulas)" sai em Windows-1252, nao
 *     em UTF-8: lido como UTF-8, "Joao" com til vira lixo. Se os bytes nao forem
 *     UTF-8 valido, a leitura cai para Windows-1252. O BOM do "CSV UTF-8" sai.
 *   - **Quebra de linha dentro de aspas.** Observacao com Enter e comum; o
 *     registro termina no fim da linha fora de aspas, e o numero da linha
 *     apontado nos erros e o da linha em que o registro comeca, como o Excel
 *     mostra.
 */

export interface RegistroDoCsv {
  /** Linha do arquivo em que o registro comeca (o cabecalho e a linha 1). */
  linha: number;
  campos: string[];
}

export interface CsvLido {
  separador: ';' | ',' | '\t';
  cabecalho: string[];
  registros: RegistroDoCsv[];
}

const SEPARADORES = [';', ',', '\t'] as const;

/**
 * O que o Windows-1252 poe nos bytes 0x80 a 0x9F, onde o Latin-1 tem
 * controles: euro, aspas curvas, travessao, reticencias... Os cinco bytes sem
 * caractere ficam como o proprio byte, como manda o WHATWG.
 */
const WINDOWS_1252_80_A_9F = [
  0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030,
  0x160, 0x2039, 0x152, 0x8d, 0x17d, 0x8f, 0x90, 0x2018, 0x2019, 0x201c,
  0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0x9d,
  0x17e, 0x178,
];

/**
 * Windows-1252 sem o `TextDecoder`: no Node 20, o da imagem de producao, ele
 * decodifica esses bytes como Latin-1 e o "€" vira um caractere de controle.
 */
function deWindows1252(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    .toString('latin1')
    .replace(/[\u0080-\u009f]/g, (c) =>
      String.fromCharCode(WINDOWS_1252_80_A_9F[c.charCodeAt(0) - 0x80]),
    );
}

/** UTF-8 quando os bytes permitem; senao Windows-1252, o "CSV" do Excel. */
export function decodificar(bytes: Uint8Array): string {
  let texto: string;

  try {
    texto = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    texto = deWindows1252(bytes);
  }

  return texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto;
}

/** O separador que mais aparece na primeira linha, fora de aspas. */
export function detectarSeparador(texto: string): CsvLido['separador'] {
  const contagem = new Map<string, number>(SEPARADORES.map((s) => [s, 0]));
  let entreAspas = false;

  for (const caractere of texto) {
    if (caractere === '"') {
      entreAspas = !entreAspas;
    } else if (!entreAspas && (caractere === '\n' || caractere === '\r')) {
      break;
    } else if (!entreAspas && contagem.has(caractere)) {
      contagem.set(caractere, (contagem.get(caractere) ?? 0) + 1);
    }
  }

  let escolhido: CsvLido['separador'] = ',';
  let maior = 0;

  for (const separador of SEPARADORES) {
    const vezes = contagem.get(separador) ?? 0;

    if (vezes > maior) {
      escolhido = separador;
      maior = vezes;
    }
  }

  return escolhido;
}

/**
 * Le o CSV inteiro (RFC 4180, com `""` para aspas dentro de aspas). Registro
 * so com campos vazios e pulado: o Excel deixa `;;;` no fim do arquivo.
 */
export function lerCsv(texto: string): CsvLido {
  const conteudo = texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto;
  const separador = detectarSeparador(conteudo);
  const linhasLidas: RegistroDoCsv[] = [];

  let campos: string[] = [];
  let campo = '';
  let entreAspas = false;
  let linhaAtual = 1;
  let inicioDoRegistro = 1;

  const fecharRegistro = () => {
    campos.push(campo);

    if (campos.some((valor) => valor.trim() !== '')) {
      linhasLidas.push({ linha: inicioDoRegistro, campos });
    }

    campos = [];
    campo = '';
  };

  for (let i = 0; i < conteudo.length; i++) {
    const caractere = conteudo[i];

    if (entreAspas) {
      if (caractere === '"') {
        if (conteudo[i + 1] === '"') {
          campo += '"';
          i++;
        } else {
          entreAspas = false;
        }
      } else if (caractere === '\r') {
        // \r\n dentro de aspas vira \n (o \n vem na proxima volta); \r
        // sozinho, de arquivo do Mac antigo, tambem.
        if (conteudo[i + 1] !== '\n') {
          campo += '\n';
          linhaAtual++;
        }
      } else {
        if (caractere === '\n') linhaAtual++;
        campo += caractere;
      }
      continue;
    }

    if (caractere === '"' && campo.trim() === '') {
      entreAspas = true;
      campo = '';
    } else if (caractere === separador) {
      campos.push(campo);
      campo = '';
    } else if (caractere === '\n' || caractere === '\r') {
      if (caractere === '\r' && conteudo[i + 1] === '\n') i++;
      fecharRegistro();
      linhaAtual++;
      inicioDoRegistro = linhaAtual;
    } else {
      campo += caractere;
    }
  }

  if (campo !== '' || campos.length > 0) {
    fecharRegistro();
  }

  const [cabecalho, ...registros] = linhasLidas;

  return {
    separador,
    cabecalho: cabecalho?.campos.map((nome) => nome.trim()) ?? [],
    registros,
  };
}
