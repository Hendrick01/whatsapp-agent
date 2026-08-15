import { PapelUsuario, PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

/**
 * Cria a clinica inicial e o usuario ADMIN.
 *
 * Idempotente: rodar de novo nao duplica nem sobrescreve a senha de um usuario
 * ja existente. Rode com `npm run seed -w @whatsapp-agent/api`.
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

async function main(): Promise<void> {
  const nomeClinica = process.env.SEED_CLINICA_NOME ?? 'Clinica Modelo';
  const email = (process.env.SEED_ADMIN_EMAIL ?? 'admin@clinica.local')
    .toLowerCase()
    .trim();
  const senha = process.env.SEED_ADMIN_SENHA ?? 'admin12345';

  const clinica = await prisma.clinica.upsert({
    where: { slug: slugificar(nomeClinica) },
    update: {},
    create: { nome: nomeClinica, slug: slugificar(nomeClinica) },
  });

  const existente = await prisma.usuario.findUnique({ where: { email } });

  if (existente) {
    console.log(`Usuario ${email} ja existe — nada a fazer.`);
    return;
  }

  await prisma.usuario.create({
    data: {
      clinicaId: clinica.id,
      nome: process.env.SEED_ADMIN_NOME ?? 'Administrador',
      email,
      senhaHash: await bcrypt.hash(senha, 10),
      papel: PapelUsuario.ADMIN,
    },
  });

  console.log(`Clinica "${clinica.nome}" e admin ${email} criados.`);
  console.log('Troque a senha do admin antes de qualquer uso real.');
}

main()
  .catch((erro) => {
    console.error(erro);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
