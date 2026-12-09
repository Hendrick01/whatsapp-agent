import { CanalCampanha, CategoriaTemplate, Prisma } from '@prisma/client';

/**
 * O que toda empresa nova recebe, venha ela do seed ou da area Plataforma
 * (Lote 8). Um lugar so: se o seed e a plataforma tivessem cada um a sua
 * lista, a empresa criada pelo painel nasceria diferente da instalada.
 */

export function slugificar(valor: string): string {
  return valor
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

/**
 * Tags iniciais (ETP4). Desde o Lote 7 sem ramo: implante e limpeza eram de
 * clinica. Quem ja tem as antigas fica com elas; o seed so acrescenta.
 */
export const TAGS_PADRAO = [
  'novo lead',
  'agendamento',
  'orçamento',
  'retorno',
  'urgente',
];

/**
 * Templates que as automacoes da ETP14 precisam para falar com quem esta fora
 * da janela de 24h. Entram como PENDENTE: o texto e o nosso, mas quem aprova e
 * a Meta — o `meta_template_name` e preenchido depois da aprovacao.
 */
export const TEMPLATES_PADRAO: {
  nome: string;
  categoria: CategoriaTemplate;
  texto: string;
}[] = [
  {
    nome: 'confirmacao_agendamento',
    categoria: CategoriaTemplate.UTILITY,
    texto:
      'Olá, {{1}}! Seu horário na {{2}} está confirmado para {{3}}. Se precisar remarcar, responda esta mensagem.',
  },
  {
    nome: 'lembrete_consulta',
    categoria: CategoriaTemplate.UTILITY,
    texto:
      'Olá, {{1}}! Passando para lembrar do seu horário amanhã, {{2}}, na {{3}}. Podemos confirmar?',
  },
  {
    nome: 'retorno_falta',
    categoria: CategoriaTemplate.UTILITY,
    texto:
      // Preso ao horario que nao aconteceu, sem "sentimos sua falta": com cara
      // de reengajamento, a Meta cobra como marketing (Lote 4, armadilha 18).
      'Olá, {{1}}. Seu horário de {{2}} ficou em aberto. Quer remarcar? É só responder esta mensagem.',
  },
  {
    nome: 'pesquisa_satisfacao',
    categoria: CategoriaTemplate.MARKETING,
    texto:
      'Olá, {{1}}! Como foi seu atendimento na {{2}}? Sua resposta ajuda a gente a melhorar.',
  },
];

/**
 * Campanha organica, tags e templates. Idempotente (`upsert` com `update: {}`):
 * rodar de novo nao duplica nem desfaz o que a empresa ja ajustou.
 */
export async function semearPadroesDaEmpresa(
  db: Prisma.TransactionClient,
  clinicaId: string,
): Promise<void> {
  // Campanha default da ETP10: todo lead sem parametro de anuncio cai aqui, o
  // que mantem os relatorios da ETP12 somando 100% dos leads.
  await db.campanha.upsert({
    where: { clinicaId_nome: { clinicaId, nome: 'Orgânico' } },
    update: {},
    create: { clinicaId, nome: 'Orgânico', canal: CanalCampanha.ORGANICO },
  });

  for (const nome of TAGS_PADRAO) {
    await db.tag.upsert({
      where: { clinicaId_nome: { clinicaId, nome } },
      update: {},
      create: { clinicaId, nome },
    });
  }

  for (const template of TEMPLATES_PADRAO) {
    await db.templateMensagem.upsert({
      where: { clinicaId_nome: { clinicaId, nome: template.nome } },
      // `update: {}` de proposito: se alguem ja ajustou o texto ou marcou como
      // aprovado na Meta, rodar de novo nao pode desfazer isso.
      update: {},
      create: {
        clinicaId,
        nome: template.nome,
        categoria: template.categoria,
        texto: template.texto,
      },
    });
  }
}
