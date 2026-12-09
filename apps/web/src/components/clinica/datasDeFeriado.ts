/**
 * Datas de feriado na tela x no servidor (Lote 1).
 *
 * O servidor guarda `MM-DD` (todo ano) e `AAAA-MM-DD` (uma vez só); a recepção
 * escreve como escreve no papel, `24/12` e `24/12/2026`. A conversão fica aqui
 * para a tela recusar a data torta antes de mandar, com a data como a pessoa
 * digitou na mensagem de erro.
 */

const dois = (valor: string): string => valor.padStart(2, '0');

function existe(ano: number, mes: number, dia: number): boolean {
  const data = new Date(Date.UTC(ano, mes - 1, dia));

  return (
    data.getUTCFullYear() === ano &&
    data.getUTCMonth() === mes - 1 &&
    data.getUTCDate() === dia
  );
}

/** `["12-24", "2027-01-02"]` → `"24/12\n02/01/2027"`. */
export function datasParaTela(datas: string[]): string {
  return datas
    .map((data) => {
      const partes = data.split('-');

      return partes.length === 2
        ? `${partes[1]}/${partes[0]}`
        : `${partes[2]}/${partes[1]}/${partes[0]}`;
    })
    .join('\n');
}

/**
 * Uma data por linha (vírgula também separa). Linhas em branco são ignoradas;
 * as que não viram data voltam em `invalidas`, do jeito que foram digitadas.
 */
export function datasDaTela(texto: string): {
  datas: string[];
  invalidas: string[];
} {
  const datas: string[] = [];
  const invalidas: string[] = [];

  for (const bruta of texto.split(/[\n,;]/)) {
    const linha = bruta.trim();

    if (linha === '') continue;

    const partes = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/.exec(linha);

    if (!partes) {
      invalidas.push(linha);
      continue;
    }

    const [, dia, mes, ano] = partes;
    // 2024 é bissexto: 29/02 vale como data de todo ano.
    const anoDaConferencia = ano ? Number(ano) : 2024;

    if (!existe(anoDaConferencia, Number(mes), Number(dia))) {
      invalidas.push(linha);
      continue;
    }

    const chave = `${dois(mes)}-${dois(dia)}`;
    const data = ano ? `${ano}-${chave}` : chave;

    if (!datas.includes(data)) datas.push(data);
  }

  return { datas, invalidas };
}

/** `"2026-12-25"` → `"25/12/2026"`. */
export function dataCompleta(data: string): string {
  const [ano, mes, dia] = data.split('-');

  return `${dia}/${mes}/${ano}`;
}
