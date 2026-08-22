/**
 * Confere que um backup restaurado serve para alguma coisa (Fase 15 / ETP16).
 *
 * "Backup que nunca foi restaurado nao e backup confiavel" e o que a ETP16 pede
 * literalmente. Restaurar sem conferir so troca a duvida de lugar: o
 * `pg_restore` termina com sucesso em um dump truncado, e um banco cheio de
 * tabelas vazias parece perfeitamente saudavel.
 *
 * Roda contra o `DATABASE_URL` que receber — na pratica, o banco descartavel que
 * o `deploy/scripts/testa-restauracao.sh` levanta. **Nunca aponte para
 * producao**: nada aqui escreve, mas o habito de apontar scripts para o banco da
 * clinica e o que acaba em acidente.
 *
 *   docker run --rm -e DATABASE_URL=... -e CRIPTO_CHAVE=... <imagem> \
 *     npm run verifica:restauracao -w @whatsapp-agent/api
 */
import { PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { decifrar, lerChave, PREFIXO_CIFRADO } from '../src/cripto/cripto';

const prisma = new PrismaClient();

let falhas = 0;
const ok = (mensagem: string): void => console.log(`  ok   ${mensagem}`);
const aviso = (mensagem: string): void => console.log(`  --   ${mensagem}`);
const falha = (mensagem: string): void => {
  falhas += 1;
  console.error(`  FALHA ${mensagem}`);
};
const conferir = (condicao: boolean, mensagem: string): void =>
  condicao ? ok(mensagem) : falha(mensagem);

/** Identifica a chave sem revela-la, para casar com o .meta do backup. */
export function digitalDaChave(chave: string): string {
  return createHash('sha256').update(chave).digest('hex').slice(0, 12);
}

/** Migrations que existem no repositorio, pelo nome da pasta. */
function migrationsDoRepositorio(): string[] {
  const pasta = join(__dirname, '..', 'prisma', 'migrations');

  return readdirSync(pasta, { withFileTypes: true })
    .filter((entrada) => entrada.isDirectory())
    .map((entrada) => entrada.name)
    .sort();
}

async function main(): Promise<void> {
  console.log('\nesquema:');

  const aplicadas = await prisma.$queryRaw<
    Array<{ migration_name: string; finished_at: Date | null }>
  >`SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY migration_name`;

  const nomesAplicados = new Set(
    aplicadas
      .filter((linha) => linha.finished_at !== null)
      .map((linha) => linha.migration_name),
  );
  const faltando = migrationsDoRepositorio().filter(
    (nome) => !nomesAplicados.has(nome),
  );

  conferir(
    faltando.length === 0,
    faltando.length === 0
      ? `as ${nomesAplicados.size} migrations do repositorio estao aplicadas`
      : `migrations ausentes no backup: ${faltando.join(', ')}`,
  );
  conferir(
    aplicadas.every((linha) => linha.finished_at !== null),
    'nenhuma migration ficou pela metade',
  );

  console.log('\nconteudo:');

  const contagens = {
    clinicas: await prisma.clinica.count(),
    usuarios: await prisma.usuario.count(),
    clientes: await prisma.cliente.count(),
    conversas: await prisma.conversa.count(),
    mensagens: await prisma.mensagem.count(),
    agendamentos: await prisma.agendamento.count(),
    templates: await prisma.templateMensagem.count(),
  };

  for (const [tabela, total] of Object.entries(contagens)) {
    console.log(`       ${tabela}: ${total}`);
  }

  // Um banco sem clinica e sem usuario nao restaura ninguem: e o sintoma de
  // dump truncado que o `pg_restore` bem-sucedido nao mostra.
  conferir(contagens.clinicas > 0, 'ha pelo menos uma clinica');
  conferir(contagens.usuarios > 0, 'ha pelo menos um usuario para entrar');

  console.log('\nchave de criptografia (ETP15):');

  const chaveBruta = process.env.CRIPTO_CHAVE;

  if (!chaveBruta) {
    falha('CRIPTO_CHAVE nao informada: sem ela o backup e ilegivel');
  } else {
    console.log(`       digital da chave: ${digitalDaChave(chaveBruta)}`);

    // Le pelo cliente cru: e olhando a coluna como ela esta no banco que se
    // prova que o dado esta cifrado, e nao a extension decifrando por baixo.
    const cifrados = await prisma.$queryRaw<Array<{ nome: string }>>`
      SELECT nome FROM clientes WHERE nome LIKE ${PREFIXO_CIFRADO + '%'} LIMIT 1
    `;

    if (contagens.clientes === 0) {
      aviso(
        'backup sem clientes: nao ha campo cifrado para conferir a chave (banco novo?)',
      );
    } else if (cifrados.length === 0) {
      falha(
        'ha clientes, mas nenhum campo cifrado: o dado sensivel esta em claro no backup',
      );
    } else {
      try {
        const aberto = decifrar(cifrados[0].nome, lerChave(chaveBruta));
        conferir(
          aberto.length > 0,
          'a CRIPTO_CHAVE atual abre o dado cifrado do backup',
        );
      } catch (erro) {
        falha(
          `a CRIPTO_CHAVE atual NAO abre o dado do backup (${
            erro instanceof Error ? erro.message : String(erro)
          }) — banco restaurado com a chave errada nao serve para nada`,
        );
      }
    }
  }
}

main()
  .catch((erro) => {
    falhas += 1;
    console.error('\nerro inesperado:', erro);
  })
  .finally(async () => {
    await prisma.$disconnect();

    if (falhas > 0) {
      console.error(`\n${falhas} verificacao(oes) falharam. O BACKUP NAO SERVE.`);
      process.exit(1);
    }

    console.log('\nBackup restaurado e conferido.');
  });
