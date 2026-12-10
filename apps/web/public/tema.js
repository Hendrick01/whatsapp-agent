/*
 * Aplica o tema que a pessoa escolheu antes da primeira pintura do painel
 * (Lote 13), para o claro nao piscar escuro ao abrir. Arquivo a parte porque
 * a CSP de producao (script-src 'self') bloqueia script inline.
 *
 * A troca em si mora em src/lib/tema.ts; a cor da moldura aqui tem de ser a
 * mesma de COR_DA_MOLDURA.claro de la.
 */
(function () {
  try {
    if (localStorage.getItem('tema') !== 'claro') return;
  } catch (erro) {
    return;
  }

  document.documentElement.dataset.tema = 'claro';

  var moldura = document.querySelector('meta[name="theme-color"]');
  if (moldura) moldura.setAttribute('content', '#eef2f6');

  var esquema = document.querySelector('meta[name="color-scheme"]');
  if (esquema) esquema.setAttribute('content', 'light');
})();
