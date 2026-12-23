/**
 * Service worker do painel instalavel (Lote 3, item 23 do comparativo).
 *
 * Existe para o painel abrir como aplicativo no celular, e guarda so a casca:
 * a pagina inicial e os arquivos de /assets/ (que tem hash no nome e nunca
 * mudam). Nada de /api/ nem /socket.io/ passa por aqui: conversa de paciente
 * nao fica no aparelho.
 *
 *   - pagina: rede primeiro, para cada deploy valer na hora; sem rede, a
 *     ultima casca guardada;
 *   - /tema.js: rede primeiro tambem (nao tem hash no nome); sem rede, o
 *     guardado, para o painel abrir no tema que a pessoa escolheu;
 *   - /assets/: cache primeiro, porque o nome muda quando o conteudo muda.
 *
 * Trocar VERSAO apaga o que a versao anterior guardou.
 */
const VERSAO = 'painel-v2';
const CASCA = [
  '/',
  '/tema.js',
  '/manifest.webmanifest',
  '/icons/icone-192.png',
];

self.addEventListener('install', (evento) => {
  evento.waitUntil(
    caches
      .open(VERSAO)
      .then((cache) => cache.addAll(CASCA))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (evento) => {
  evento.waitUntil(
    caches
      .keys()
      .then((nomes) =>
        Promise.all(
          nomes
            .filter((nome) => nome !== VERSAO)
            .map((nome) => caches.delete(nome)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function guardar(evento, chave, resposta) {
  if (!resposta.ok) return;
  const copia = resposta.clone();
  evento.waitUntil(
    caches.open(VERSAO).then((cache) => cache.put(chave, copia)),
  );
}

self.addEventListener('fetch', (evento) => {
  const pedido = evento.request;
  const url = new URL(pedido.url);

  if (pedido.method !== 'GET' || url.origin !== self.location.origin) return;

  // Dado de paciente: sempre da rede, nunca guardado.
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/socket.io/')
  ) {
    return;
  }

  if (pedido.mode === 'navigate') {
    evento.respondWith(
      fetch(pedido)
        .then((resposta) => {
          guardar(evento, '/', resposta);
          return resposta;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }

  if (url.pathname === '/tema.js') {
    evento.respondWith(
      fetch(pedido)
        .then((resposta) => {
          guardar(evento, '/tema.js', resposta);
          return resposta;
        })
        .catch(() => caches.match('/tema.js')),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    evento.respondWith(
      caches.match(pedido).then(
        (guardada) =>
          guardada ||
          fetch(pedido).then((resposta) => {
            guardar(evento, pedido, resposta);
            return resposta;
          }),
      ),
    );
  }
});
