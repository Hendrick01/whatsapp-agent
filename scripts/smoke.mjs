/**
 * Smoke test da infra (Fase 1).
 *
 * Valida o caminho completo: health -> HTTP -> BullMQ (Redis) -> worker ->
 * Socket.io -> cliente. Uso:
 *
 *   docker compose exec api node scripts/smoke.mjs
 *   BASE_URL=http://localhost:3000 node scripts/smoke.mjs
 */
import { io } from 'socket.io-client';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const TIMEOUT_MS = 15000;

let falhas = 0;

function ok(mensagem) {
  console.log(`  ok   ${mensagem}`);
}

function falha(mensagem) {
  falhas += 1;
  console.error(`  FALHA ${mensagem}`);
}

async function checarHealth() {
  const resposta = await fetch(`${BASE_URL}/api/health`);
  const corpo = await resposta.json();

  if (resposta.status !== 200 || corpo.status !== 'up') {
    falha(`health respondeu ${resposta.status} / ${corpo.status}`);
    console.error(JSON.stringify(corpo, null, 2));
    return;
  }

  ok('health 200 com status up');
  for (const [nome, check] of Object.entries(corpo.checks)) {
    if (check.status === 'up') {
      ok(`${nome} up (${check.latenciaMs} ms)`);
    } else {
      falha(`${nome} down: ${check.erro}`);
    }
  }
}

function conectarSocket() {
  return new Promise((resolve, reject) => {
    const socket = io(BASE_URL, { transports: ['websocket'] });
    const timer = setTimeout(
      () => reject(new Error('socket nao conectou a tempo')),
      TIMEOUT_MS,
    );

    socket.once('system:hello', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('connect_error', (erro) => {
      clearTimeout(timer);
      reject(erro);
    });
  });
}

function esperarEvento(socket, evento) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`evento ${evento} nao chegou em ${TIMEOUT_MS}ms`)),
      TIMEOUT_MS,
    );
    socket.once(evento, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

async function main() {
  console.log(`Smoke test contra ${BASE_URL}\n`);

  console.log('health:');
  await checarHealth();

  console.log('\ntempo real + fila:');
  let socket;
  try {
    socket = await conectarSocket();
    ok(`socket conectado e system:hello recebido (${socket.id})`);
  } catch (erro) {
    falha(erro.message);
    return;
  }

  try {
    const promessa = esperarEvento(socket, 'system:queue-processed');

    const resposta = await fetch(`${BASE_URL}/api/system/queue-ping`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ origem: 'smoke' }),
    });
    const { jobId } = await resposta.json();
    ok(`job ${jobId} enfileirado`);

    const payload = await promessa;
    if (payload.jobId === jobId) {
      ok(`worker processou o job ${jobId} e emitiu via socket`);
    } else {
      falha(`evento veio para o job ${payload.jobId}, esperado ${jobId}`);
    }
  } catch (erro) {
    falha(erro.message);
  } finally {
    socket.close();
  }
}

await main();

console.log(falhas === 0 ? '\nTudo verde.' : `\n${falhas} verificacao(oes) falharam.`);
process.exit(falhas === 0 ? 0 : 1);
