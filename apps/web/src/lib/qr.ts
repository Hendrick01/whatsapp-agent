/**
 * QR com a logo da clínica (Lote 3, item 25). A API devolve o QR em SVG com
 * correção de erro alta; aqui a logo entra no centro, sobre uma placa branca,
 * e o resultado vira SVG ou PNG para baixar. A logo não sai do navegador.
 */

/**
 * Lado da placa da logo, em fração do QR. Com correção H até 30% do código
 * pode faltar; 22% do lado cobre menos de 5% da área e deixa folga para a
 * margem, a sujeira e a impressão ruim.
 */
export const PROPORCAO_DA_LOGO = 0.22;

/** Mesma montagem do link da API (`apps/api/src/divulgacao/divulgacao.ts`). */
export function linkDoNumero(numero: string, mensagem = ''): string {
  const digitos = numero.replace(/\D/g, '');
  const texto = mensagem.trim();

  return texto
    ? `https://wa.me/${digitos}?text=${encodeURIComponent(texto)}`
    : `https://wa.me/${digitos}`;
}

/**
 * Mensagem do link de uma unidade (Lote 5): a marca "#codigo" no fim faz o
 * bot colocar a conversa nessa unidade, sem perguntar.
 */
export function mensagemDaUnidade(
  mensagem: string,
  codigo: string | null,
): string {
  const texto = mensagem.trim();

  return codigo ? `${texto} #${codigo}`.trim() : texto;
}

export function ehLinkDeCanal(url: string): boolean {
  return /^https:\/\/(www\.)?whatsapp\.com\/channel\/[A-Za-z0-9]{10,40}$/.test(
    url.trim(),
  );
}

/** Lado do QR, lido do `viewBox="0 0 N N"` que a biblioteca da API gera. */
export function ladoDoQr(svg: string): number {
  const lado = Number(/viewBox="0 0 (\d+(?:\.\d+)?)/.exec(svg)?.[1]);
  if (!lado) throw new Error('QR sem viewBox');
  return lado;
}

const escaparAtributo = (valor: string): string =>
  valor.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** Placa branca e logo no centro; sem logo, o QR volta como veio. */
export function svgComLogo(svg: string, logo: string | null): string {
  if (!logo) return svg;

  const lado = ladoDoQr(svg);
  const placa = lado * PROPORCAO_DA_LOGO;
  const inicio = (lado - placa) / 2;
  const folga = placa * 0.08;
  const numero = (n: number) => Number(n.toFixed(3));

  const sobreposicao =
    `<rect x="${numero(inicio)}" y="${numero(inicio)}" width="${numero(placa)}" height="${numero(placa)}" rx="${numero(placa * 0.18)}" fill="#ffffff"/>` +
    `<image href="${escaparAtributo(logo)}" x="${numero(inicio + folga)}" y="${numero(inicio + folga)}" width="${numero(placa - 2 * folga)}" height="${numero(placa - 2 * folga)}" preserveAspectRatio="xMidYMid meet"/>`;

  return svg.replace(/<\/svg>\s*$/, `${sobreposicao}</svg>`);
}

export const urlDoSvg = (svg: string): string =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** Desenha o SVG num canvas do tamanho pedido e devolve o PNG. */
export function pngDoSvg(svg: string, tamanho: number): Promise<Blob> {
  return new Promise((resolver, rejeitar) => {
    const imagem = new Image();

    imagem.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = tamanho;
      canvas.height = tamanho;
      const contexto = canvas.getContext('2d');

      if (!contexto) {
        rejeitar(new Error('Navegador sem canvas'));
        return;
      }

      // Sem suavizar: módulo do QR com borda borrada lê pior.
      contexto.imageSmoothingEnabled = false;
      contexto.drawImage(imagem, 0, 0, tamanho, tamanho);
      canvas.toBlob(
        (png) => (png ? resolver(png) : rejeitar(new Error('Falha no PNG'))),
        'image/png',
      );
    };
    imagem.onerror = () => rejeitar(new Error('Falha ao desenhar o QR'));
    imagem.src = urlDoSvg(svg);
  });
}

export function baixar(conteudo: Blob, nome: string): void {
  const url = URL.createObjectURL(conteudo);
  const link = document.createElement('a');
  link.href = url;
  link.download = nome;
  link.click();
  URL.revokeObjectURL(url);
}
