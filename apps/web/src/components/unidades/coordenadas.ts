/**
 * Coordenadas como o Google Maps copia: clique com o botão direito no lugar e
 * o primeiro item do menu copia "-23.55052, -46.63331". Aceita também o
 * formato com vírgula decimal separado por ponto e vírgula.
 */
export function lerCoordenadas(
  texto: string,
): { latitude: number; longitude: number } | null | 'invalido' {
  const limpo = texto.trim();

  if (limpo === '') {
    return null;
  }

  const normalizado = limpo.includes(';') ? limpo.replace(/,/g, '.') : limpo;
  const numeros = normalizado.match(/-?\d+(?:\.\d+)?/g) ?? [];

  if (numeros.length !== 2) {
    return 'invalido';
  }

  const [latitude, longitude] = numeros.map(Number);

  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    return 'invalido';
  }

  return { latitude, longitude };
}

export function escreverCoordenadas(unidade: {
  latitude: number | null;
  longitude: number | null;
}): string {
  return unidade.latitude === null || unidade.longitude === null
    ? ''
    : `${unidade.latitude}, ${unidade.longitude}`;
}
