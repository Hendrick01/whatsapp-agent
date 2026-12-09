import { Clinica, PapelUsuario, Prisma, PrismaClient } from '@prisma/client';
import { HORARIO_PADRAO } from '../src/atendimento/horario';
import {
  semearPadroesDaEmpresa,
  slugificar,
  TAGS_PADRAO,
  TEMPLATES_PADRAO,
} from '../src/plataforma/padroes-da-empresa';
import * as bcrypt from 'bcryptjs';

/**
 * Cria a clinica inicial, o usuario ADMIN e os dados de base do dominio
 * (campanha organica, tags e templates).
 *
 * Idempotente: rodar de novo nao duplica nada nem sobrescreve a senha de um
 * usuario ja existente. Rode com `npm run seed -w @whatsapp-agent/api`.
 */
const prisma = new PrismaClient();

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
  // A mesma lista da empresa criada pela area Plataforma (Lote 8).
  await semearPadroesDaEmpresa(prisma, clinica.id);

  console.log(
    `Dominio semeado: 1 campanha organica, ${TAGS_PADRAO.length} tags, ${TEMPLATES_PADRAO.length} templates.`,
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
