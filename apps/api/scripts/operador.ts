/**
 * Marca (ou desmarca) o operador da plataforma (Lote 8).
 *
 *   npm run operador -w @whatsapp-agent/api -- pessoa@empresa.com
 *   npm run operador -w @whatsapp-agent/api -- pessoa@empresa.com --remover
 *   docker compose exec api npm run operador -w @whatsapp-agent/api -- pessoa@empresa.com
 *
 * O operador cadastra empresas e liga o WhatsApp delas, entao enxerga acima de
 * qualquer empresa. Por isso a marca nao existe no painel: so quem tem acesso
 * ao servidor a da ou tira. Vale na proxima requisicao a area Plataforma,
 * porque o guard le a marca do banco, e nao do token da sessao.
 */
import { PrismaClient } from '@prisma/client';

async function main(): Promise<void> {
  const argumentos = process.argv.slice(2);
  const remover = argumentos.includes('--remover');
  const email = argumentos
    .find((a) => !a.startsWith('--'))
    ?.toLowerCase()
    .trim();

  if (!email) {
    console.error(
      'Uso: npm run operador -w @whatsapp-agent/api -- <email> [--remover]',
    );
    process.exitCode = 2;
    return;
  }

  const prisma = new PrismaClient();

  try {
    const usuario = await prisma.usuario.findUnique({
      where: { email },
      select: { id: true, ativo: true, operador: true, papel: true },
    });

    if (!usuario) {
      console.error(`Nenhum usuario com o e-mail ${email}.`);
      process.exitCode = 1;
      return;
    }

    if (!remover && !usuario.ativo) {
      console.error(`${email} esta desativado: reative antes de dar a marca.`);
      process.exitCode = 1;
      return;
    }

    if (remover) {
      const restantes = await prisma.usuario.count({
        where: { operador: true, ativo: true, id: { not: usuario.id } },
      });

      if (usuario.operador && restantes === 0) {
        console.warn(
          'Aviso: era o unico operador ativo. Sem operador ninguem cadastra empresa nova.',
        );
      }
    }

    await prisma.usuario.update({
      where: { id: usuario.id },
      data: { operador: !remover },
    });

    console.log(
      remover
        ? `${email} deixou de ser operador da plataforma.`
        : `${email} agora e operador da plataforma (papel na empresa: ${usuario.papel}).`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

void main();
