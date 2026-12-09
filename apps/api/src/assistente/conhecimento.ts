import { TipoDeConhecimento } from '@prisma/client';
import { normalizar } from '../atendimento/escolha-digitada';

/**
 * Base de conhecimento da secretária (Lote 6). A empresa cadastra o que ela
 * pode dizer; para cada mensagem, só os itens que têm a ver com ela vão ao
 * modelo. A escolha é por palavras, aqui no código: nada de conversa sai para
 * um serviço de busca, e o resultado é o mesmo toda vez.
 */

export const TIPOS_DE_CONHECIMENTO: Record<TipoDeConhecimento, string> = {
  PRODUTO: 'Produto',
  SERVICO: 'Serviço',
  PERGUNTA: 'Pergunta frequente',
  POLITICA: 'Regra da casa',
  OUTRO: 'Outro',
};

export const NOMES_DOS_TIPOS = Object.keys(
  TIPOS_DE_CONHECIMENTO,
) as TipoDeConhecimento[];

export const TITULO_MAXIMO = 80;
export const CONTEUDO_MAXIMO = 1500;
export const PALAVRAS_MAXIMAS = 15;
export const PALAVRA_MAXIMA = 40;
export const CONHECIMENTOS_POR_EMPRESA = 500;

/** Texto que sai sozinho vai como está para o cliente: curto. */
export const CONTEUDO_PARA_SAIR_SOZINHO = 600;

/** Quantos itens vão ao modelo por mensagem, e até quantos caracteres. */
export const CONHECIMENTOS_NO_CONTEXTO = 6;
export const CARACTERES_NO_CONTEXTO = 4000;

export interface ItemDeConhecimento {
  id: string;
  tipo: TipoDeConhecimento;
  titulo: string;
  conteudo: string;
  palavrasChave: string[];
  /** Lote 6: no modo sozinha, o texto pode sair como está. */
  respondeSozinha: boolean;
  atualizadoEm: Date;
}

export interface DadosDoConhecimento {
  tipo?: unknown;
  titulo?: unknown;
  conteudo?: unknown;
  palavrasChave?: unknown;
  ativo?: unknown;
  respondeSozinha?: unknown;
  /** Só na criação, pelo "Ensinar isso". */
  sugestaoId?: unknown;
}

/** Marcas que o rascunho do "Ensinar isso" põe no lugar de dado do cliente. */
export const MARCAS_DE_DADO = /\[(?:nome do cliente|número|e-mail)\]/;

const ehTipo = (valor: unknown): valor is TipoDeConhecimento =>
  typeof valor === 'string' && (NOMES_DOS_TIPOS as string[]).includes(valor);

/**
 * Validação do que vem do painel. `novo`: tipo, título e conteúdo são
 * obrigatórios; na edição, só o que veio é conferido.
 */
export function problemaNoConhecimento(
  dados: DadosDoConhecimento,
  novo: boolean,
): string | null {
  if (novo || dados.tipo !== undefined) {
    if (!ehTipo(dados.tipo)) {
      return `Tipo desconhecido: use ${NOMES_DOS_TIPOS.join(', ')}`;
    }
  }

  if (novo || dados.titulo !== undefined) {
    if (typeof dados.titulo !== 'string' || !dados.titulo.trim()) {
      return 'Informe o título';
    }
    if (dados.titulo.trim().length > TITULO_MAXIMO) {
      return `O título passou de ${TITULO_MAXIMO} caracteres`;
    }
  }

  if (novo || dados.conteudo !== undefined) {
    if (typeof dados.conteudo !== 'string' || !dados.conteudo.trim()) {
      return 'Escreva o que a secretária pode dizer';
    }
    if (dados.conteudo.trim().length > CONTEUDO_MAXIMO) {
      return `O texto passou de ${CONTEUDO_MAXIMO} caracteres`;
    }
  }

  if (dados.palavrasChave !== undefined) {
    if (
      !Array.isArray(dados.palavrasChave) ||
      dados.palavrasChave.some((p) => typeof p !== 'string')
    ) {
      return 'Informe as palavras-chave como uma lista de textos';
    }
    if (dados.palavrasChave.length > PALAVRAS_MAXIMAS) {
      return `Use até ${PALAVRAS_MAXIMAS} palavras-chave`;
    }
    if (
      (dados.palavrasChave as string[]).some(
        (p) => p.trim().length > PALAVRA_MAXIMA,
      )
    ) {
      return `Cada palavra-chave vai até ${PALAVRA_MAXIMA} caracteres`;
    }
  }

  if (dados.ativo !== undefined && typeof dados.ativo !== 'boolean') {
    return 'Informe "ativo" como verdadeiro ou falso';
  }

  if (
    dados.respondeSozinha !== undefined &&
    typeof dados.respondeSozinha !== 'boolean'
  ) {
    return 'Informe "responde sozinha" como verdadeiro ou falso';
  }

  if (dados.sugestaoId !== undefined && typeof dados.sugestaoId !== 'string') {
    return 'Sugestão inválida';
  }

  const textos = [dados.titulo, dados.conteudo, dados.palavrasChave]
    .flat()
    .filter((texto): texto is string => typeof texto === 'string');
  if (textos.some((texto) => MARCAS_DE_DADO.test(texto))) {
    return 'Troque ou apague as marcas entre colchetes, como [nome do cliente]: o que fica aqui vale para todos os clientes';
  }

  return null;
}

/** Minúsculas, sem acento, sem repetida e sem vazia, na ordem em que vieram. */
export function limparPalavrasChave(palavras: string[]): string[] {
  return [
    ...new Set(palavras.map(normalizar).filter((palavra) => palavra !== '')),
  ];
}

// ---------------------------------------------------------------------------
// Escolha do que vai ao modelo
// ---------------------------------------------------------------------------

/** Palavras que não dizem o assunto: ficam fora da conta. */
const VAZIAS = new Set([
  'que',
  'qual',
  'quais',
  'quando',
  'onde',
  'como',
  'quanto',
  'quanta',
  'quantos',
  'quantas',
  'para',
  'pra',
  'pro',
  'por',
  'com',
  'sem',
  'uma',
  'uns',
  'umas',
  'dos',
  'das',
  'nos',
  'nas',
  'num',
  'numa',
  'aos',
  'mas',
  'mais',
  'muito',
  'muita',
  'tem',
  'tenho',
  'ter',
  'voce',
  'voces',
  'vcs',
  'seu',
  'sua',
  'seus',
  'suas',
  'meu',
  'minha',
  'isso',
  'esse',
  'essa',
  'este',
  'esta',
  'aqui',
  'ali',
  'entre',
  'sobre',
  'gostaria',
  'queria',
  'quero',
  'saber',
  'pode',
  'podem',
  'posso',
  'fazer',
  'faz',
  'favor',
  'obrigado',
  'obrigada',
  'ola',
  'bom',
  'boa',
  'dia',
  'tarde',
  'noite',
  'tudo',
  'bem',
  'sim',
  'nao',
  'ainda',
  'tambem',
  'entao',
  'agora',
  'hoje',
  'vou',
  'vai',
  'ser',
  'estou',
  'esta',
  'sao',
  'era',
  'foi',
]);

/** Plural para o singular, do jeito simples: "cartões" e "cartão" se encontram. */
function singular(palavra: string): string {
  if (palavra.length <= 3) return palavra;
  if (/(oes|aes)$/.test(palavra)) return palavra.slice(0, -3) + 'ao';
  if (/ns$/.test(palavra)) return palavra.slice(0, -2) + 'm';
  if (/[rsz]es$/.test(palavra)) return palavra.slice(0, -2);
  if (/s$/.test(palavra)) return palavra.slice(0, -1);
  return palavra;
}

/** Termos de um texto que contam para a busca. */
export function termos(texto: string): string[] {
  return [
    ...new Set(
      normalizar(texto)
        .split(' ')
        .filter((palavra) => palavra.length >= 3 && !VAZIAS.has(palavra))
        .map(singular),
    ),
  ];
}

/**
 * Dois termos falam da mesma coisa: iguais, ou com pelo menos 5 letras em
 * comum no começo ("parcelar" e "parcelamento", "entrega" e "entregam").
 */
function casam(a: string, b: string): boolean {
  if (a === b) return true;

  let comum = 0;
  while (comum < a.length && comum < b.length && a[comum] === b[comum]) {
    comum += 1;
  }

  return comum >= 5;
}

const PESO_DO_TITULO = 3;
const PESO_DA_PALAVRA_CHAVE = 3;
const PESO_DO_CONTEUDO = 1;

/** Nota do item para a pergunta: por termo, o maior peso onde ele aparece. */
export function relevancia(
  daPergunta: string[],
  item: Pick<ItemDeConhecimento, 'titulo' | 'conteudo' | 'palavrasChave'>,
): number {
  const doTitulo = termos(item.titulo);
  const dasChaves = item.palavrasChave.flatMap(termos);
  const doConteudo = termos(item.conteudo);

  return daPergunta.reduce((nota, termo) => {
    const achou = (lista: string[]) => lista.some((t) => casam(termo, t));

    if (achou(doTitulo)) return nota + PESO_DO_TITULO;
    if (achou(dasChaves)) return nota + PESO_DA_PALAVRA_CHAVE;
    if (achou(doConteudo)) return nota + PESO_DO_CONTEUDO;
    return nota;
  }, 0);
}

export interface ConhecimentoEscolhido<T extends ItemDeConhecimento> {
  item: T;
  nota: number;
}

/**
 * Os itens que têm a ver com o texto, do mais ao menos relevante (empate: o
 * mais recente), até o limite de itens e de caracteres. Nenhum termo em comum,
 * nenhum item: a secretária não recebe o que não foi perguntado.
 */
export function escolherConhecimentos<T extends ItemDeConhecimento>(
  texto: string,
  itens: T[],
  limite = CONHECIMENTOS_NO_CONTEXTO,
  orcamento = CARACTERES_NO_CONTEXTO,
): ConhecimentoEscolhido<T>[] {
  const daPergunta = termos(texto);
  if (daPergunta.length === 0) return [];

  const ordenados = itens
    .map((item) => ({ item, nota: relevancia(daPergunta, item) }))
    .filter(({ nota }) => nota > 0)
    .sort(
      (a, b) =>
        b.nota - a.nota ||
        b.item.atualizadoEm.getTime() - a.item.atualizadoEm.getTime(),
    );

  const escolhidos: ConhecimentoEscolhido<T>[] = [];
  let usados = 0;

  for (const escolhido of ordenados) {
    if (escolhidos.length >= limite) break;

    const tamanho =
      escolhido.item.titulo.length + escolhido.item.conteudo.length;
    if (usados + tamanho > orcamento) continue;

    escolhidos.push(escolhido);
    usados += tamanho;
  }

  return escolhidos;
}

/** Como os itens aparecem para o modelo, numerados. */
export function blocoDeConhecimento(
  itens: Pick<ItemDeConhecimento, 'tipo' | 'titulo' | 'conteudo'>[],
): string {
  if (itens.length === 0) {
    return 'O que você sabe sobre o assunto desta conversa: nada cadastrado ainda.';
  }

  return [
    'O que você sabe sobre o assunto desta conversa (use só o que responde à pergunta):',
    ...itens.map(
      (item, indice) =>
        `[${indice + 1}] ${TIPOS_DE_CONHECIMENTO[item.tipo]} · ${item.titulo.trim()}: ${item.conteudo.trim()}`,
    ),
  ].join('\n');
}
