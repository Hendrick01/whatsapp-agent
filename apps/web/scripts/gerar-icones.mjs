/**
 * Gera os ícones PNG do painel instalável (Lote 3, item 23) a partir do mesmo
 * desenho do favicon: quadrado verde com o balão escuro.
 *
 *   node scripts/gerar-icones.mjs
 *
 * Sem dependência: desenha pixel a pixel, com 4x4 amostras por pixel para a
 * borda não serrilhar, e grava o PNG com o zlib do próprio Node. Os arquivos
 * ficam em `public/icons/` e vão para o repositório; rode de novo só se o
 * desenho mudar.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

const VERDE = [0x25, 0xd3, 0x66];
const ESCURO = [0x0b, 0x12, 0x20];
const AMOSTRAS = 4;

const pasta = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'public',
  'icons',
);

/** Balão do favicon, no quadro de 32x32: elipse mais a ponta embaixo. */
function dentroDoBalao(x, y) {
  const elipse = ((x - 16) / 10) ** 2 + ((y - 14.5) / 8.5) ** 2 <= 1;
  return elipse || dentroDoTriangulo(x, y, [9.8, 20.5], [8, 26], [13.6, 23.2]);
}

function dentroDoTriangulo(x, y, [ax, ay], [bx, by], [cx, cy]) {
  const lado = (px, py, qx, qy) => (x - qx) * (py - qy) - (px - qx) * (y - qy);
  const d1 = lado(ax, ay, bx, by);
  const d2 = lado(bx, by, cx, cy);
  const d3 = lado(cx, cy, ax, ay);
  const negativo = d1 < 0 || d2 < 0 || d3 < 0;
  const positivo = d1 > 0 || d2 > 0 || d3 > 0;
  return !(negativo && positivo);
}

/** Quadrado de cantos arredondados (raio 8 em 32, como o favicon). */
function dentroDoFundo(x, y, cantos) {
  if (!cantos) return true;
  const r = 8;
  const cx = Math.min(Math.max(x, r), 32 - r);
  const cy = Math.min(Math.max(y, r), 32 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

/**
 * `escala` encolhe o balão em volta do centro: o ícone "maskable" precisa
 * caber no círculo central de 80%, porque o Android recorta o resto.
 */
function desenhar(tamanho, { cantos, escala }) {
  const pixels = Buffer.alloc(tamanho * tamanho * 4);

  for (let py = 0; py < tamanho; py++) {
    for (let px = 0; px < tamanho; px++) {
      let fundo = 0;
      let balao = 0;

      for (let sy = 0; sy < AMOSTRAS; sy++) {
        for (let sx = 0; sx < AMOSTRAS; sx++) {
          const x = ((px + (sx + 0.5) / AMOSTRAS) / tamanho) * 32;
          const y = ((py + (sy + 0.5) / AMOSTRAS) / tamanho) * 32;

          if (!dentroDoFundo(x, y, cantos)) continue;
          fundo++;

          const bx = 16 + (x - 16) / escala;
          const by = 16 + (y - 16) / escala;
          if (dentroDoBalao(bx, by)) balao++;
        }
      }

      const total = AMOSTRAS * AMOSTRAS;
      const k = fundo === 0 ? 0 : balao / fundo;
      const i = (py * tamanho + px) * 4;

      for (let c = 0; c < 3; c++) {
        pixels[i + c] = Math.round(VERDE[c] * (1 - k) + ESCURO[c] * k);
      }
      pixels[i + 3] = Math.round((fundo / total) * 255);
    }
  }

  return png(tamanho, pixels);
}

function bloco(tipo, dados) {
  const tamanho = Buffer.alloc(4);
  tamanho.writeUInt32BE(dados.length);
  const corpo = Buffer.concat([Buffer.from(tipo, 'ascii'), dados]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(corpo));
  return Buffer.concat([tamanho, corpo, crc]);
}

function png(tamanho, rgba) {
  const cabecalho = Buffer.alloc(13);
  cabecalho.writeUInt32BE(tamanho, 0);
  cabecalho.writeUInt32BE(tamanho, 4);
  cabecalho[8] = 8; // bits por canal
  cabecalho[9] = 6; // RGBA
  // 10..12: compressão, filtro e entrelaçamento padrão (zero)

  const linhas = Buffer.alloc(tamanho * (tamanho * 4 + 1));
  for (let y = 0; y < tamanho; y++) {
    rgba.copy(
      linhas,
      y * (tamanho * 4 + 1) + 1,
      y * tamanho * 4,
      (y + 1) * tamanho * 4,
    );
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    bloco('IHDR', cabecalho),
    bloco('IDAT', deflateSync(linhas, { level: 9 })),
    bloco('IEND', Buffer.alloc(0)),
  ]);
}

const ICONES = [
  ['icone-192.png', 192, { cantos: true, escala: 1 }],
  ['icone-512.png', 512, { cantos: true, escala: 1 }],
  // Fundo inteiro e balão menor: o Android aplica a própria máscara.
  ['icone-maskable-512.png', 512, { cantos: false, escala: 0.72 }],
  // O iOS arredonda os cantos sozinho e não aceita transparência.
  ['apple-touch-icon.png', 180, { cantos: false, escala: 0.82 }],
];

mkdirSync(pasta, { recursive: true });

for (const [nome, tamanho, opcoes] of ICONES) {
  writeFileSync(join(pasta, nome), desenhar(tamanho, opcoes));
  console.log(`public/icons/${nome} (${tamanho}x${tamanho})`);
}
