import { CategoriaTemplate } from '@prisma/client';
import { normalizar } from '../atendimento/escolha-digitada';

/**
 * Template de utilidade com cara de oferta (Lote 4, armadilha 18 do guia).
 *
 * Quem classifica e a Meta, e ela reclassifica para marketing o que
 * parece promocao ou reengajamento, mesmo cadastrado como utilidade. A
 * diferenca e de quase 10 vezes no preco (R$ 0,32 contra R$ 0,035 por
 * mensagem, Brasil, 2026). Isto so avisa antes de mandar para aprovacao:
 * palavra da lista nao prova nada, e falta dela tambem nao.
 */

/** Expressoes ja normalizadas (sem acento, minusculas, so letras e digitos). */
const EXPRESSOES = [
  'desconto',
  'descontos',
  'promocao',
  'promocoes',
  'promocional',
  'oferta',
  'ofertas',
  'gratis',
  'gratuito',
  'gratuita',
  'aproveite',
  'imperdivel',
  'cupom',
  'brinde',
  'sorteio',
  'novidade',
  'novidades',
  'lancamento',
  'black friday',
  'por apenas',
  'so hoje',
  'somente hoje',
  'ultimas vagas',
  'ultimos dias',
  'por tempo limitado',
  'condicao especial',
  'condicoes especiais',
  'nao perca',
  'sentimos sua falta',
  'estamos com saudade',
];

const PERCENTUAL = /\d+\s*%/;

/** O que no texto lembra oferta, na ordem da lista; vazio quando nada. */
export function sinaisDeOferta(texto: string): string[] {
  const normalizado = ` ${normalizar(texto)} `;
  const achados = EXPRESSOES.filter((expressao) =>
    normalizado.includes(` ${expressao} `),
  );

  return PERCENTUAL.test(texto) ? [...achados, '%'] : achados;
}

/** Aviso para o painel, ou `null` quando nao ha o que avisar. */
export function avisoDeCategoria(
  categoria: CategoriaTemplate,
  texto: string,
): string | null {
  if (categoria === CategoriaTemplate.MARKETING) return null;

  const sinais = sinaisDeOferta(texto);
  if (sinais.length === 0) return null;

  return (
    `O texto tem cara de oferta (${sinais.map((s) => `"${s}"`).join(', ')}): ` +
    'a Meta pode classificar como marketing, que custa cerca de 10 vezes mais. ' +
    'Prenda o texto a um horário marcado ou pagamento do cliente, ou cadastre como MARKETING.'
  );
}
