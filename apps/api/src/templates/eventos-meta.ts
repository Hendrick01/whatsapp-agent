import { CategoriaTemplate, StatusAprovacaoMeta } from '@prisma/client';
import type { EventoTemplate } from '../whatsapp/payload';

/**
 * Traducao das notificacoes de template da Meta para o que muda no cadastro
 * (Lote 1, item 2 do comparativo com o guia).
 *
 * Funcao pura, como o parser do webhook: o vocabulario da Meta e o que mais
 * muda, e aqui ele fica isolado e coberto por teste.
 */

export interface MudancaDeTemplate {
  status?: StatusAprovacaoMeta;
  categoria?: CategoriaTemplate;
  /** Texto para o painel. `null` limpa um motivo antigo (ex.: reaprovado). */
  motivo: string | null;
  /**
   * Noticia ruim para a clinica: o template parou de enviar, vai parar, ou
   * ficou mais caro (virou marketing). O painel destaca.
   */
  alerta: boolean;
}

/**
 * Status da Meta -> nosso status. O que nao esta aqui (FLAGGED, eventos novos
 * que a Meta venha a criar) nao muda o status: fica so registrado.
 */
const STATUS_DA_META: Record<string, StatusAprovacaoMeta> = {
  APPROVED: StatusAprovacaoMeta.APROVADO,
  // Saiu da pausa ou da desativacao e voltou a poder ser enviado.
  REINSTATED: StatusAprovacaoMeta.APROVADO,
  REJECTED: StatusAprovacaoMeta.REJEITADO,
  PENDING: StatusAprovacaoMeta.PENDENTE,
  IN_APPEAL: StatusAprovacaoMeta.PENDENTE,
  PAUSED: StatusAprovacaoMeta.PAUSADO,
  DISABLED: StatusAprovacaoMeta.DESATIVADO,
  PENDING_DELETION: StatusAprovacaoMeta.DESATIVADO,
  DELETED: StatusAprovacaoMeta.DESATIVADO,
  ARCHIVED: StatusAprovacaoMeta.DESATIVADO,
};

const CATEGORIAS: Record<string, CategoriaTemplate> = {
  MARKETING: CategoriaTemplate.MARKETING,
  UTILITY: CategoriaTemplate.UTILITY,
  AUTHENTICATION: CategoriaTemplate.AUTHENTICATION,
};

const STATUS_RUINS: StatusAprovacaoMeta[] = [
  StatusAprovacaoMeta.REJEITADO,
  StatusAprovacaoMeta.PAUSADO,
  StatusAprovacaoMeta.DESATIVADO,
];

const ROTULO_DO_EVENTO: Record<string, string> = {
  REJECTED: 'Rejeitado pela Meta',
  PAUSED: 'Pausado pela Meta por qualidade baixa',
  DISABLED: 'Desativado pela Meta',
  PENDING_DELETION: 'Marcado para exclusao na Meta',
  DELETED: 'Excluido na Meta',
  ARCHIVED: 'Arquivado na Meta',
  IN_APPEAL: 'Em recurso na Meta',
};

function comMotivo(rotulo: string, evento: EventoTemplate): string {
  const extras = [evento.motivo, evento.detalhe].filter(Boolean).join(' - ');

  return extras ? `${rotulo} (${extras})` : rotulo;
}

export function mudancaDoEvento(
  evento: EventoTemplate,
): MudancaDeTemplate | undefined {
  if (evento.campo === 'template_category_update') {
    return mudancaDeCategoria(evento);
  }

  const codigo = evento.eventoMeta ?? '';

  if (codigo === 'FLAGGED') {
    // Continua enviando, mas a Meta avisa que pode pausar se a qualidade nao
    // melhorar: o status fica, o aviso aparece.
    return {
      motivo: comMotivo(
        'Sinalizado pela Meta por qualidade baixa: pode ser pausado',
        evento,
      ),
      alerta: true,
    };
  }

  const status = STATUS_DA_META[codigo];

  if (!status) {
    return undefined;
  }

  const rotulo = ROTULO_DO_EVENTO[codigo];

  return {
    status,
    motivo: rotulo ? comMotivo(rotulo, evento) : null,
    alerta: STATUS_RUINS.includes(status),
  };
}

/**
 * `template_category_update` chega em dois momentos, com os campos mudando de
 * sentido entre eles (documentacao da Meta, "Template categorization"):
 *   - aviso antecipado: `correct_category` traz a categoria que vai valer em
 *     24h, e `new_category` ainda e a atual. A categoria nao muda agora;
 *   - mudanca feita: `new_category` e a nova e `previous_category` a anterior.
 */
function mudancaDeCategoria(
  evento: EventoTemplate,
): MudancaDeTemplate | undefined {
  const prevista = evento.categoriaPrevista
    ? CATEGORIAS[evento.categoriaPrevista]
    : undefined;
  const nova = evento.categoriaNova
    ? CATEGORIAS[evento.categoriaNova]
    : undefined;

  if (prevista && prevista !== nova) {
    return {
      motivo: `A Meta vai mudar a categoria para ${prevista} em ate 24h`,
      alerta: prevista === CategoriaTemplate.MARKETING,
    };
  }

  if (!nova) {
    return undefined;
  }

  const de = evento.categoriaAnterior ? `${evento.categoriaAnterior} -> ` : '';

  return {
    categoria: nova,
    motivo: `Categoria alterada pela Meta: ${de}${nova}`,
    // Marketing custa varias vezes o preco de utilidade.
    alerta: nova === CategoriaTemplate.MARKETING,
  };
}
