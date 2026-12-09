/**
 * Planilha do uso e custo do mes (Lote 9), para cobrar as empresas.
 *
 * CSV no formato que o Excel em portugues abre direto, sem assistente de
 * importacao: separador `;` (a virgula e a casa decimal), numero com virgula,
 * UTF-8 com BOM (sem ele os acentos viram lixo) e quebra de linha CRLF.
 */
import type { UsoDaEmpresa, UsoDoMes } from './uso.service';

const CATEGORIAS: Record<string, string> = {
  marketing: 'Marketing',
  utility: 'Utilidade',
  authentication: 'Autenticação',
  service: 'Atendimento',
};

const BOM = '\uFEFF';
const SEPARADOR = ';';
const QUEBRA = '\r\n';

const rotulo = (categoria: string) => CATEGORIAS[categoria] ?? categoria;

/** Reais com duas casas e virgula: 64.5 -> "64,50". */
const reais = (valor: number) => valor.toFixed(2).replace('.', ',');

/**
 * Um campo do CSV. Texto que comeca com = + - @ (ou tab/CR) viraria formula
 * no Excel: ganha um apostrofo na frente (OWASP, injecao de CSV). Aspas,
 * separador e quebra de linha pedem o campo entre aspas.
 */
export function campo(valor: string | number): string {
  if (typeof valor === 'number') return String(valor);

  const seguro = /^[=+\-@\t\r]/.test(valor) ? `'${valor}` : valor;

  return /[";\r\n]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro;
}

/** Categorias com preco primeiro (ordem do `.env`), depois as que so apareceram. */
function categoriasDe(uso: UsoDoMes): string[] {
  const vistas = new Set(
    uso.empresas.flatMap((e) => e.custo.porCategoria.map((l) => l.categoria)),
  );
  const comPreco = Object.keys(uso.precos);

  return [
    ...comPreco,
    ...[...vistas].filter((c) => !comPreco.includes(c)).sort(),
  ];
}

const daCategoria = (empresa: UsoDaEmpresa, categoria: string) =>
  empresa.custo.porCategoria.find((l) => l.categoria === categoria);

export function planilhaDoUso(uso: UsoDoMes): string {
  const categorias = categoriasDe(uso);

  const cabecalho = [
    'Mês',
    'Empresa',
    'Endereço',
    'Situação',
    'Fuso do mês',
    'Conversas',
    'Recebidas',
    'Enviadas',
    'Recusadas pela Meta',
    'Cobradas',
    'Gratuitas',
    'Aguardando a Meta',
    ...categorias.flatMap((c) => [
      `${rotulo(c)} (mensagens)`,
      `${rotulo(c)} (R$)`,
    ]),
    'Custo estimado (R$)',
    'Teto (R$)',
    'Teto',
    'Passou do teto',
    'Falta preço de categoria',
  ];

  const linhas = uso.empresas.map((empresa) => [
    uso.mes,
    empresa.nome,
    empresa.slug,
    empresa.ativa ? 'Ativa' : 'Desativada',
    empresa.fusoHorario,
    empresa.conversas,
    empresa.mensagens.recebidas,
    empresa.mensagens.enviadas,
    empresa.mensagens.falharam,
    empresa.custo.cobradas,
    empresa.custo.gratuitas,
    empresa.custo.aguardandoMeta,
    ...categorias.flatMap((categoria) => {
      const linha = daCategoria(empresa, categoria);

      // Vazio so quando falta preco; categoria sem uso no mes custa 0,00.
      return [
        linha?.mensagens ?? 0,
        linha?.total === null ? '' : reais(linha?.total ?? 0),
      ];
    }),
    reais(empresa.custo.total),
    empresa.teto.valor === null ? '' : reais(empresa.teto.valor),
    empresa.teto.proprio ? 'Próprio' : 'Padrão da plataforma',
    empresa.teto.acima ? 'Sim' : 'Não',
    empresa.custo.incompleto ? 'Sim' : 'Não',
  ]);

  const total = [
    uso.mes,
    'Total',
    '',
    '',
    '',
    uso.total.conversas,
    uso.total.recebidas,
    uso.total.enviadas,
    uso.total.falharam,
    uso.total.cobradas,
    uso.total.gratuitas,
    uso.total.aguardandoMeta,
    ...categorias.flatMap((categoria) => {
      const doMes = uso.empresas.map((e) => daCategoria(e, categoria));
      const semPreco = doMes.some((l) => l !== undefined && l.total === null);
      const reaisDoMes = doMes.reduce((soma, l) => soma + (l?.total ?? 0) * 100, 0);

      return [
        doMes.reduce((soma, l) => soma + (l?.mensagens ?? 0), 0),
        semPreco ? '' : reais(Math.round(reaisDoMes) / 100),
      ];
    }),
    reais(uso.total.custo),
    '',
    '',
    `${uso.total.acimaDoTeto} empresa(s)`,
    uso.total.incompleto ? 'Sim' : 'Não',
  ];

  return (
    BOM +
    [cabecalho, ...linhas, total]
      .map((linha) => linha.map(campo).join(SEPARADOR))
      .join(QUEBRA) +
    QUEBRA
  );
}
