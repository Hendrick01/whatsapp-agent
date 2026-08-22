/**
 * Verificacao ponta a ponta do limite de tentativas de login (Fase 14.5,
 * item 5).
 *
 * O buraco que o item fechou: a rota de login era publica e ilimitada, entao um
 * script podia varrer senhas o dia inteiro contra o painel — a unica porta da
 * clinica alem do webhook da Meta.
 *
 * O que so este script alcanca (os testes de unidade nao): que o guard esta
 * mesmo pendurado na rota, que a resposta traz `Retry-After`, que a tentativa
 * entra na trilha da ETP15 e que a senha certa tambem e recusada enquanto o
 * bloqueio vale — que e o ponto do mecanismo.
 *
 * Ele mexe nos contadores do Redis de verdade, entao limpa as chaves `login:*`
 * no comeco e no fim: deixar um bloqueio para tras travaria o proximo script.
 *
 *   docker compose exec api npm run verifica:login -w @whatsapp-agent/api
 */
import { PapelUsuario, PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import Redis from 'ioredis';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const EXECUCAO = Date.now().toString(36);
const SENHA = 'limite-de-login-12345';
const EMAIL = `bloqueio-${EXECUCAO}@teste.local`;

/** Espelha os defaults do env.validation; o .env de desenvolvimento repete. */
const MAX_POR_CONTA = Number(process.env.LOGIN_MAX_TENTATIVAS ?? 5);
const MAX_POR_IP = Number(process.env.LOGIN_MAX_TENTATIVAS_IP ?? 20);
const BLOQUEIO_MINUTOS = Number(process.env.LOGIN_BLOQUEIO_MINUTOS ?? 15);

const prisma = new PrismaClient();
const redis = new Redis({
  host: process.env.REDIS_HOST ?? 'localhost',
  port: Number(process.env.REDIS_PORT ?? 6379),
  password: process.env.REDIS_PASSWORD || undefined,
  maxRetriesPerRequest: null,
});

let falhas = 0;
const ok = (mensagem: string): void => console.log(`  ok   ${mensagem}`);
const falha = (mensagem: string): void => {
  falhas += 1;
  console.error(`  FALHA ${mensagem}`);
};
const conferir = (condicao: boolean, mensagem: string): void =>
  condicao ? ok(mensagem) : falha(mensagem);

interface Resposta {
  status: number;
  retryAfter: string | null;
  corpo: { message?: string; accessToken?: string };
}

async function tentarLogin(email: string, senha: string): Promise<Resposta> {
  const resposta = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha }),
  });

  return {
    status: resposta.status,
    retryAfter: resposta.headers.get('retry-after'),
    corpo: (await resposta.json().catch(() => ({}))) as Resposta['corpo'],
  };
}

async function chamar(
  token: string,
  metodo: string,
  caminho: string,
): Promise<number> {
  const resposta = await fetch(`${BASE_URL}/api${caminho}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${token}` },
  });

  return resposta.status;
}

/** Zera os contadores para o script nao herdar (nem deixar) bloqueio. */
async function limparContadores(): Promise<void> {
  const chaves = await redis.keys('login:*');

  if (chaves.length > 0) {
    await redis.del(...chaves);
  }
}

async function main(): Promise<void> {
  await limparContadores();

  const clinica = await prisma.clinica.findFirstOrThrow({ where: { ativa: true } });
  const alvo = await prisma.usuario.create({
    data: {
      clinicaId: clinica.id,
      nome: `bloqueio ${EXECUCAO}`,
      email: EMAIL,
      senhaHash: await bcrypt.hash(SENHA, 10),
      papel: PapelUsuario.ATENDENTE,
    },
  });

  // --- bloqueio da conta ---------------------------------------------------
  console.log('\nbloqueio por tentativas na mesma conta:');

  for (let tentativa = 1; tentativa < MAX_POR_CONTA; tentativa += 1) {
    const resposta = await tentarLogin(EMAIL, 'senha-errada');
    conferir(
      resposta.status === 401,
      `tentativa ${tentativa} de ${MAX_POR_CONTA} ainda responde 401`,
    );
  }

  const bloqueou = await tentarLogin(EMAIL, 'senha-errada');
  conferir(
    bloqueou.status === 429,
    `a tentativa ${MAX_POR_CONTA} bloqueia a conta (429)`,
  );
  conferir(
    Number(bloqueou.retryAfter) > 0 &&
      Number(bloqueou.retryAfter) <= BLOQUEIO_MINUTOS * 60,
    `a resposta diz quando voltar (Retry-After: ${bloqueou.retryAfter})`,
  );
  conferir(
    /\d+ minutos?\./.test(bloqueou.corpo.message ?? ''),
    'a mensagem traz o tempo de espera em minutos',
  );
  conferir(
    !/conta|cadastr|existe/i.test(bloqueou.corpo.message ?? ''),
    'a mensagem nao diz se a conta existe',
  );

  const comSenhaCerta = await tentarLogin(EMAIL, SENHA);
  conferir(
    comSenhaCerta.status === 429 && !comSenhaCerta.corpo.accessToken,
    'a senha certa tambem e recusada enquanto o bloqueio vale',
  );

  // --- trilha de auditoria (ETP15) ----------------------------------------
  console.log('\ntrilha de auditoria:');
  // A auditoria e gravada fora do caminho da resposta (fire-and-forget).
  await new Promise((resolve) => setTimeout(resolve, 500));

  const registros = await prisma.logAuditoria.findMany({
    where: { usuarioId: alvo.id, recurso: 'sessao' },
    orderBy: { criadoEm: 'asc' },
  });

  conferir(
    registros.filter((registro) => registro.statusHttp === 401).length ===
      MAX_POR_CONTA - 1,
    'cada tentativa recusada entrou na trilha como 401',
  );
  conferir(
    registros.some((registro) => registro.statusHttp === 429),
    'a tentativa que bloqueou entrou como 429, separada das outras',
  );
  conferir(
    registros.every((registro) => {
      const texto = JSON.stringify(registro);
      return !texto.includes('senha-errada') && !texto.includes(SENHA);
    }),
    'nenhuma senha digitada foi parar na trilha',
  );

  // --- liberacao pela gestao ----------------------------------------------
  console.log('\nliberacao pelo painel:');
  const admin = await tentarLogin(
    process.env.SEED_ADMIN_EMAIL ?? 'admin@clinica.local',
    process.env.SEED_ADMIN_SENHA ?? 'admin12345',
  );
  conferir(
    admin.status === 200,
    'o bloqueio de uma conta nao atrapalha o login das outras',
  );

  const liberou = await chamar(
    admin.corpo.accessToken ?? '',
    'DELETE',
    `/usuarios/${alvo.id}/bloqueio`,
  );
  conferir(liberou === 204, 'a gestao libera a conta pelo painel (204)');

  const depoisDaLiberacao = await tentarLogin(EMAIL, SENHA);
  conferir(
    depoisDaLiberacao.status === 200,
    'a conta liberada entra na hora, sem esperar o prazo',
  );

  // --- o sucesso zera o contador ------------------------------------------
  console.log('\ncontador depois de entrar:');
  for (let tentativa = 0; tentativa < MAX_POR_CONTA - 1; tentativa += 1) {
    await tentarLogin(EMAIL, 'senha-errada');
  }
  await tentarLogin(EMAIL, SENHA);
  const aposSucesso = await tentarLogin(EMAIL, 'senha-errada');
  conferir(
    aposSucesso.status === 401,
    'entrar zera as falhas anteriores: a proxima nao bloqueia de imediato',
  );

  // --- e-mail que nao existe ----------------------------------------------
  console.log('\ne-mail inexistente:');
  await limparContadores();
  const inexistente = `ninguem-${EXECUCAO}@teste.local`;
  let ultimo: Resposta = { status: 0, retryAfter: null, corpo: {} };

  for (let tentativa = 0; tentativa < MAX_POR_CONTA; tentativa += 1) {
    ultimo = await tentarLogin(inexistente, 'chute');
  }

  conferir(
    ultimo.status === 429,
    'e-mail que nao existe bloqueia igual: o 429 nao denuncia quem tem conta',
  );

  // --- bloqueio por IP ----------------------------------------------------
  // Por ultimo de proposito: uma vez bloqueado o IP, nada mais passa daqui.
  console.log('\nbloqueio por IP (contas diferentes):');
  await limparContadores();

  for (let tentativa = 0; tentativa < MAX_POR_IP; tentativa += 1) {
    await tentarLogin(`espalhado-${tentativa}-${EXECUCAO}@teste.local`, 'chute');
  }

  const outraConta = await tentarLogin(EMAIL, SENHA);
  conferir(
    outraConta.status === 429,
    'uma senha so espalhada por muitas contas bloqueia o IP inteiro',
  );

  // --- limpeza -------------------------------------------------------------
  console.log('\nlimpeza:');
  await limparContadores();
  await prisma.logAuditoria.deleteMany({ where: { usuarioId: alvo.id } });
  await prisma.refreshToken.deleteMany({ where: { usuarioId: alvo.id } });
  await prisma.usuario.delete({ where: { id: alvo.id } });
  const restantes = await redis.keys('login:*');
  conferir(
    restantes.length === 0,
    'contadores zerados e usuario de teste removido',
  );
}

main()
  .catch((erro) => {
    falhas += 1;
    console.error('\nerro inesperado:', erro);
  })
  .finally(async () => {
    await prisma.$disconnect();
    redis.disconnect();

    if (falhas > 0) {
      console.error(`\n${falhas} verificacao(oes) falharam.`);
      process.exit(1);
    }

    console.log('\nLimite de tentativas de login verificado.');
  });
