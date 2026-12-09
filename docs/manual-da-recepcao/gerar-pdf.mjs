/**
 * Gera manual-da-recepcao.pdf a partir do HTML ao lado (Lote 3, item 26),
 * com o Edge ou o Chrome em modo headless. Sem dependencia nova.
 *
 *   node docs/manual-da-recepcao/gerar-pdf.mjs
 *
 * Fora do Windows, aponte o navegador em NAVEGADOR=/caminho/do/chrome.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const pasta = dirname(fileURLToPath(import.meta.url));
const origem = join(pasta, 'manual-da-recepcao.html');
const destino = join(pasta, 'manual-da-recepcao.pdf');

const candidatos = [
  process.env.NAVEGADOR,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

const navegador = candidatos.find((caminho) => existsSync(caminho));

if (!navegador) {
  console.error('Nenhum Edge ou Chrome encontrado; defina NAVEGADOR.');
  process.exit(1);
}

execFileSync(
  navegador,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-pdf-header-footer',
    `--print-to-pdf=${destino}`,
    pathToFileURL(origem).href,
  ],
  { stdio: 'inherit' },
);

console.log(`${destino} (${Math.round(statSync(destino).size / 1024)} KB)`);
