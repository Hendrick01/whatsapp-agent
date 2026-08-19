/**
 * Smoke test da infra (Fases 1 e 2).
 *
 * Valida health -> login -> rota protegida -> papeis -> HTTP -> BullMQ (Redis)
 * -> worker -> Socket.io autenticado. Uso:
 *
 *   docker compose exec api node scripts/smoke.mjs
 *   BASE_URL=http://localhost:3000 node scripts/smoke.mjs
 */
import { io } from 'socket.io-client';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@clinica.local';
const SENHA = process.env.SEED_ADMIN_SENHA ?? 'admin12345';
const TIMEOUT_MS = 15000;

let falhas = 0;

const ok = (mensagem) => console.log(`  ok   ${mensagem}`);
const falha = (mensagem) => {
  falhas += 1;
  console.error(`  FALHA ${mensagem}`);
};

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

async function autenticar() {
  const semToken = await fetch(`${BASE_URL}/api/auth/me`);
  if (semToken.status === 401) {
    ok('rota protegida recusa requisicao sem token (401)');
  } else {
    falha(`rota protegida devolveu ${semToken.status} sem token`);
  }

  const errado = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, senha: 'senha-errada' }),
  });
  if (errado.status === 401) {
    ok('login com senha errada recusado (401)');
  } else {
    falha(`login com senha errada devolveu ${errado.status}`);
  }

  const resposta = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, senha: SENHA }),
  });

  if (resposta.status !== 200) {
    falha(`login falhou com ${resposta.status} (o seed ja rodou?)`);
    return null;
  }

  const sessao = await resposta.json();
  // Desde a Fase 14 o refresh token vem em cookie httpOnly (ETP15), nao no
  // corpo. O smoke guarda o cookie porque e ele que a rota de refresh le.
  sessao.cookie = cookieDeRefresh(resposta);
  ok(`login ok como ${sessao.usuario.email} (${sessao.usuario.papel})`);
  return sessao;
}

/** Le so o par `refresh_token=...` do Set-Cookie, que e o que precisamos reenviar. */
function cookieDeRefresh(resposta) {
  const bruto = resposta.headers.get('set-cookie') ?? '';
  const par = bruto.split(';')[0];

  return par.startsWith('refresh_token=') ? par : null;
}

async function checarRotacaoDeSessao(sessao) {
  const renovar = (cookie) =>
    fetch(`${BASE_URL}/api/auth/refresh`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
      },
    });

  if (!sessao.cookie) {
    falha('login nao devolveu o cookie httpOnly do refresh token');
    return sessao;
  }
  ok('refresh token entregue em cookie httpOnly (ETP15)');

  if (sessao.refreshToken !== undefined) {
    falha('o refresh token ainda esta vazando no corpo da resposta');
  } else {
    ok('o refresh token nao aparece no corpo da resposta');
  }

  const renovada = await renovar(sessao.cookie);
  if (renovada.status !== 200) {
    falha(`refresh devolveu ${renovada.status}`);
    return sessao;
  }
  ok('refresh token rotacionado');

  const reuso = await renovar(sessao.cookie);
  if (reuso.status === 401) {
    ok('reuso do refresh antigo bloqueado (401)');
  } else {
    falha(`reuso do refresh antigo devolveu ${reuso.status}`);
  }

  // A deteccao de reuso revoga todas as sessoes, entao voltamos a logar.
  return (await autenticarSilencioso()) ?? sessao;
}

async function autenticarSilencioso() {
  const resposta = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, senha: SENHA }),
  });

  return resposta.status === 200 ? resposta.json() : null;
}

function conectarSocket(accessToken) {
  return new Promise((resolve, reject) => {
    const socket = io(BASE_URL, {
      transports: ['websocket'],
      auth: { token: accessToken },
    });
    const timer = setTimeout(
      () => reject(new Error('socket nao conectou a tempo')),
      TIMEOUT_MS,
    );

    socket.once('system:hello', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('system:unauthorized', () => {
      clearTimeout(timer);
      reject(new Error('handshake recusado pelo gateway'));
    });
    socket.once('connect_error', (erro) => {
      clearTimeout(timer);
      reject(erro);
    });
  });
}

function checarSocketSemToken() {
  return new Promise((resolve) => {
    const socket = io(BASE_URL, { transports: ['websocket'] });
    const encerrar = (resultado) => {
      clearTimeout(timer);
      socket.close();
      resolve(resultado);
    };
    const timer = setTimeout(() => encerrar(false), TIMEOUT_MS);

    socket.once('system:unauthorized', () => encerrar(true));
    socket.once('system:hello', () => encerrar(false));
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

async function checarFila(sessao) {
  let socket;
  try {
    socket = await conectarSocket(sessao.accessToken);
    ok(`socket autenticado conectado (${socket.id})`);
  } catch (erro) {
    falha(erro.message);
    return;
  }

  try {
    const promessa = esperarEvento(socket, 'system:queue-processed');

    const resposta = await fetch(`${BASE_URL}/api/system/queue-ping`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessao.accessToken}`,
      },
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

async function main() {
  console.log(`Smoke test contra ${BASE_URL}\n`);

  console.log('health:');
  await checarHealth();

  console.log('\nautenticacao:');
  let sessao = await autenticar();
  if (!sessao) return;

  sessao = await checarRotacaoDeSessao(sessao);

  console.log('\ntempo real + fila:');
  if (await checarSocketSemToken()) {
    ok('socket sem token e recusado pelo gateway');
  } else {
    falha('socket sem token nao foi recusado');
  }
  await checarFila(sessao);
}

await main();

console.log(
  falhas === 0 ? '\nTudo verde.' : `\n${falhas} verificacao(oes) falharam.`,
);
process.exit(falhas === 0 ? 0 : 1);
