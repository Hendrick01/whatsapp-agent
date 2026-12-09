import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * O painel serve a qualquer ramo (Lote 7): o texto que a equipe le na tela nao
 * pode supor clinica. Nomes internos (clinicaId, Dentista, AgendarConsulta,
 * lembrete_consulta) ficam; o que se confere e frase e rotulo.
 */

// Caminho montado à mão: o Vite reescreve `new URL(..., import.meta.url)`.
const SRC = dirname(fileURLToPath(import.meta.url));

const RAMO =
  /\b(cl[ií]nicas?|pacientes?|dentistas?|consultas?|odontol[oó]gic[ao]s?|prontu[aá]rios?)\b/i;

function arquivosDoPainel(pasta: string): string[] {
  return readdirSync(pasta, { withFileTypes: true }).flatMap((item) => {
    const caminho = join(pasta, item.name);

    if (item.isDirectory()) return arquivosDoPainel(caminho);

    return /\.tsx?$/.test(item.name) && !/\.spec\.tsx?$/.test(item.name)
      ? [caminho]
      : [];
  });
}

/** Tira cada `${...}`, mesmo com template dentro: o que esta ali e codigo. */
function semInterpolacoes(codigo: string): string {
  let saida = '';

  for (let i = 0; i < codigo.length; i++) {
    if (codigo[i] !== '$' || codigo[i + 1] !== '{') {
      saida += codigo[i];
      continue;
    }

    let nivel = 0;
    for (i += 1; i < codigo.length; i++) {
      if (codigo[i] === '{') nivel++;
      if (codigo[i] === '}' && --nivel === 0) break;
    }
    saida += ' ';
  }

  return saida;
}

/**
 * Strings e texto de JSX, sem comentarios. Fica de fora o que nao e frase:
 * chave, rota, classe ou valor guardado (sem espaco e sem cara de palavra
 * com inicial maiuscula, como "Dentista").
 */
function textosVisiveis(codigo: string): string[] {
  const semComentarios = semInterpolacoes(codigo)
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  const textos: string[] = [];

  for (const achado of semComentarios.matchAll(
    /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g,
  )) {
    textos.push(achado[1] ?? achado[2] ?? achado[3] ?? '');
  }

  // Entre > e < tambem cai codigo (generics como useState<X>), que tem ; = [ ].
  for (const achado of semComentarios.matchAll(/>([^<>{}]*)</g)) {
    if (!/[;=[\]]/.test(achado[1])) textos.push(achado[1]);
  }

  return textos
    .map((texto) => texto.trim())
    .filter((texto) => /\s/.test(texto) || /^[A-ZÀ-Ú][a-zà-ú]+$/.test(texto));
}

describe('texto do painel sem ramo (Lote 7)', () => {
  it('a conferencia pega rotulo e frase, e deixa nome interno passar', () => {
    const exemplo = `
      // Agenda do dentista: comentario nao conta.
      const rota = '/api/dentistas';
      const papel = 'DENTISTA';
      const template = 'lembrete_consulta';
      <label htmlFor="agenda-dentista">Dentista</label>
      <p>{dentista.nome}</p>
      const [dentistas, setDentistas] = useState<Dentista[]>([]);
      const aviso = \`Horário com \${dentista.nome}\${dentista.especialidade ? \` · \${dentista.especialidade}\` : ''}\`;
      const vazio = 'Nenhuma consulta nesse dia.';
    `;

    expect(textosVisiveis(exemplo).filter((t) => RAMO.test(t))).toEqual([
      'Nenhuma consulta nesse dia.',
      'Dentista',
    ]);
  });

  it('nenhum texto do painel fala de clinica, paciente, dentista ou consulta', () => {
    const achados = arquivosDoPainel(SRC).flatMap((arquivo) =>
      textosVisiveis(readFileSync(arquivo, 'utf8'))
        .filter((texto) => RAMO.test(texto))
        .map((texto) => `${relative(SRC, arquivo)}: ${texto}`),
    );

    expect(achados).toEqual([]);
  });
});
