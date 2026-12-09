import {
  CanalCampanha,
  CategoriaTemplate,
  Clinica,
  PapelUsuario,
  Prisma,
  PrismaClient,
} from '@prisma/client';
import { HORARIO_PADRAO } from '../src/atendimento/horario';
import * as bcrypt from 'bcryptjs';

/**
 * Cria a clinica inicial, o usuario ADMIN e os dados de base do dominio
 * (campanha organica, tags e templates).
 *
 * Idempotente: rodar de novo nao duplica nada nem sobrescreve a senha de um
 * usuario ja existente. Rode com `npm run seed -w @whatsapp-agent/api`.
 */
const prisma = new PrismaClient();

function slugificar(valor: string): string {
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
const TAGS = ['novo lead', 'agendamento', 'orçamento', 'retorno', 'urgente'];

/**
 * Templates que as automacoes da ETP14 precisam para falar com quem esta fora
 * da janela de 24h. Entram como PENDENTE: o texto e o nosso, mas quem aprova e
 * a Meta — o `meta_template_name` e preenchido depois da aprovacao.
 */
const TEMPLATES: {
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

async function semearAdmin(clinica: Clinica): Promise<void> {
  const email = (process.env.SEED_ADMIN_EMAIL ?? 'admin@clinica.local')
    .toLowerCase()
    .trim();
  const senha = process.env.SEED_ADMIN_SENHA ?? 'admin12345';

  const existente = await prisma.usuario.findUnique({ where: { email } });
  // Operador da plataforma (Lote 8): o admin do seed e quem instala, entao e
  // ele quem cadastra as proximas empresas. Numa instalacao anterior ao Lote 8
  // ninguem tem a marca ainda, e o admin existente a recebe uma unica vez.
  const haOperador = (await prisma.usuario.count({ where: { operador: true } })) > 0;

  if (existente) {
    console.log(`Usuario ${email} ja existe — senha preservada.`);

    if (!haOperador && existente.papel === PapelUsuario.ADMIN) {
      await prisma.usuario.update({
        where: { id: existente.id },
        data: { operador: true },
      });
      console.log(`${email} passa a ser o operador da plataforma.`);
    }

    return;
  }

  await prisma.usuario.create({
    data: {
      clinicaId: clinica.id,
      nome: process.env.SEED_ADMIN_NOME ?? 'Administrador',
      email,
      senhaHash: await bcrypt.hash(senha, 10),
      papel: PapelUsuario.ADMIN,
      operador: !haOperador,
    },
  });

  console.log(`Admin ${email} criado. Troque a senha antes de qualquer uso real.`);
}

async function semearDominio(clinica: Clinica): Promise<void> {
  // Campanha default da ETP10: todo lead sem parametro de anuncio cai aqui, o
  // que mantem os relatorios da ETP12 somando 100% dos leads.
  await prisma.campanha.upsert({
    where: { clinicaId_nome: { clinicaId: clinica.id, nome: 'Orgânico' } },
    update: {},
    create: {
      clinicaId: clinica.id,
      nome: 'Orgânico',
      canal: CanalCampanha.ORGANICO,
    },
  });

  for (const nome of TAGS) {
    await prisma.tag.upsert({
      where: { clinicaId_nome: { clinicaId: clinica.id, nome } },
      update: {},
      create: { clinicaId: clinica.id, nome },
    });
  }

  for (const template of TEMPLATES) {
    await prisma.templateMensagem.upsert({
      where: { clinicaId_nome: { clinicaId: clinica.id, nome: template.nome } },
      // `update: {}` de proposito: se alguem ja ajustou o texto ou marcou como
      // aprovado na Meta, o seed nao pode desfazer isso.
      update: {},
      create: {
        clinicaId: clinica.id,
        nome: template.nome,
        categoria: template.categoria,
        texto: template.texto,
      },
    });
  }

  console.log(
    `Dominio semeado: 1 campanha organica, ${TAGS.length} tags, ${TEMPLATES.length} templates.`,
  );
}

async function main(): Promise<void> {
  // Sem nome no .env, o seed reaproveita a primeira empresa que existir:
  // rodar de novo depois do Lote 7, que trocou o nome padrao de "Clinica
  // Modelo" para "Empresa Modelo", nao pode criar uma segunda empresa.
  const nomeDado = process.env.SEED_CLINICA_NOME?.trim();
  const existente = nomeDado
    ? null
    : await prisma.clinica.findFirst({ orderBy: { criadoEm: 'asc' } });
  const nomeClinica = nomeDado || existente?.nome || 'Empresa Modelo';

  // O webhook descobre a clinica pelo `phone_number_id` do evento, entao o
  // numero configurado no `.env` precisa estar gravado na clinica (ETP5).
  const metaPhoneNumberId = process.env.META_PHONE_NUMBER_ID?.trim() || null;
  const metaWabaId = process.env.META_WABA_ID?.trim() || null;

  const clinica = await prisma.clinica.upsert({
    where: existente ? { id: existente.id } : { slug: slugificar(nomeClinica) },
    update: {
      ...(metaPhoneNumberId ? { metaPhoneNumberId } : {}),
      ...(metaWabaId ? { metaWabaId } : {}),
    },
    create: {
      nome: nomeClinica,
      slug: slugificar(nomeClinica),
      metaPhoneNumberId,
      metaWabaId,
      // Gravado explicito para a clinica ter o que editar depois; o codigo cai
      // neste mesmo default se a coluna estiver nula (ETP11).
      horarioAtendimento: HORARIO_PADRAO as unknown as Prisma.InputJsonValue,
    },
  });

  console.log(`Empresa "${clinica.nome}" pronta (${clinica.id}).`);

  if (!clinica.horarioAtendimento) {
    await prisma.clinica.update({
      where: { id: clinica.id },
      data: {
        horarioAtendimento: HORARIO_PADRAO as unknown as Prisma.InputJsonValue,
      },
    });
    console.log('Horario de atendimento padrao gravado (seg-sex 8-18, sab 8-12).');
  }

  if (clinica.metaPhoneNumberId) {
    console.log(`Numero da Meta vinculado: ${clinica.metaPhoneNumberId}.`);
  } else {
    console.log(
      'Sem META_PHONE_NUMBER_ID no .env: o webhook vai descartar eventos ate a empresa ter um numero vinculado.',
    );
  }

  await semearAdmin(clinica);
  await semearDominio(clinica);
}

main()
  .catch((erro) => {
    console.error(erro);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
