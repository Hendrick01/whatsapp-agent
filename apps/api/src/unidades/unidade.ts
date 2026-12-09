/**
 * Regras das unidades de uma clinica (Lote 5, item 22 do comparativo com o
 * guia de plataforma de atendimento).
 *
 * Os tetos vem da lista do WhatsApp, por onde o bot pergunta a unidade: no
 * maximo 10 linhas, titulo de ate 24 caracteres e descricao de ate 72.
 */

export const UNIDADES_POR_CLINICA = 10;
export const NOME_MAXIMO = 24;
export const ENDERECO_MAXIMO = 72;
export const CODIGO_MINIMO = 2;
export const CODIGO_MAXIMO = 20;

/** "Zona Sul!" vira "zona-sul": o codigo vai no texto do link da unidade. */
export function normalizarCodigo(bruto: string): string {
  return bruto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function problemaNoCodigo(codigo: string): string | null {
  if (codigo.length < CODIGO_MINIMO || codigo.length > CODIGO_MAXIMO) {
    return `O código da unidade tem de ${CODIGO_MINIMO} a ${CODIGO_MAXIMO} letras ou números`;
  }

  return null;
}

export function problemaNoNome(nome: string): string | null {
  if (nome === '') {
    return 'Dê um nome à unidade';
  }

  if (nome.length > NOME_MAXIMO) {
    return `O nome passa de ${NOME_MAXIMO} caracteres, o limite da lista do WhatsApp`;
  }

  return null;
}

export function problemaNoEndereco(endereco: string): string | null {
  return endereco.length > ENDERECO_MAXIMO
    ? `O endereço passa de ${ENDERECO_MAXIMO} caracteres, o limite da lista do WhatsApp`
    : null;
}

export interface Ponto {
  latitude: number;
  longitude: number;
}

/** Os dois numeros ou nenhum; fora da faixa e erro de digitacao. */
export function problemaNoPonto(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
): string | null {
  const temLatitude = latitude !== null && latitude !== undefined;
  const temLongitude = longitude !== null && longitude !== undefined;

  if (temLatitude !== temLongitude) {
    return 'Informe latitude e longitude juntas, ou nenhuma das duas';
  }

  if (temLatitude && (latitude < -90 || latitude > 90)) {
    return 'Latitude fora da faixa de -90 a 90';
  }

  if (temLongitude && (longitude < -180 || longitude > 180)) {
    return 'Longitude fora da faixa de -180 a 180';
  }

  return null;
}

const RAIO_DA_TERRA_KM = 6371;

/** Distancia em linha reta (haversine). Basta para escolher a mais perto. */
export function distanciaEmKm(a: Ponto, b: Ponto): number {
  const radianos = (graus: number) => (graus * Math.PI) / 180;
  const dLat = radianos(b.latitude - a.latitude);
  const dLon = radianos(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radianos(a.latitude)) *
      Math.cos(radianos(b.latitude)) *
      Math.sin(dLon / 2) ** 2;

  return 2 * RAIO_DA_TERRA_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * A unidade mais perto de quem mandou a localizacao. Unidade sem ponto no
 * mapa fica de fora; sem nenhuma com ponto, nao ha como sugerir.
 */
export function maisPerto<
  U extends { latitude: number | null; longitude: number | null },
>(unidades: U[], ponto: Ponto): { unidade: U; km: number } | null {
  let melhor: { unidade: U; km: number } | null = null;

  for (const unidade of unidades) {
    if (unidade.latitude === null || unidade.longitude === null) {
      continue;
    }

    const km = distanciaEmKm(ponto, {
      latitude: unidade.latitude,
      longitude: unidade.longitude,
    });

    if (!melhor || km < melhor.km) {
      melhor = { unidade, km };
    }
  }

  return melhor;
}

/** Botao que abre a lista de unidades (ate 20 caracteres na Cloud API). */
export const ROTULO_LISTA_DE_UNIDADES = 'Ver unidades';

const PREFIXO_DA_LINHA = 'unid_';

/** Id da linha da lista: o uuid da unidade, estavel mesmo se o codigo mudar. */
export const idDaLinha = (unidadeId: string): string =>
  `${PREFIXO_DA_LINHA}${unidadeId}`;

export const unidadeDaLinha = (
  respostaId: string | undefined,
): string | undefined =>
  respostaId?.startsWith(PREFIXO_DA_LINHA)
    ? respostaId.slice(PREFIXO_DA_LINHA.length)
    : undefined;

/** "2,6" perto, "14" longe: precisao de sobra para "a uns N km". */
export function kmLegivel(km: number): string {
  return km < 10
    ? (Math.round(km * 10) / 10).toFixed(1).replace('.', ',')
    : String(Math.round(km));
}

/**
 * Marca da unidade no texto que o link dela deixa pronto (Lote 5): "Ola!
 * Quero atendimento. #zona-sul". Vale em qualquer ponto da mensagem.
 */
export function codigoNoTexto(texto: string | undefined): string | undefined {
  const achado = texto?.match(/(?:^|\s)#([A-Za-z0-9-]{2,20})(?=$|[\s.,!?;:)])/);

  return achado ? normalizarCodigo(achado[1]) : undefined;
}

/**
 * Quem ve a conversa (Lote 5). Sem unidade marcada a pessoa ve todas; com
 * alguma, ve as dessas unidades e as que ainda nao tem unidade, para nenhum
 * paciente ficar sem ninguem que o enxergue.
 */
export function vePelaUnidade(
  unidadeIds: readonly string[],
  unidadeId: string | null | undefined,
): boolean {
  if (!unidadeId) {
    return true;
  }

  return unidadeIds.length === 0 || unidadeIds.includes(unidadeId);
}

/** Pode receber a conversa (sugestao, transferencia): admin ou quem a ve. */
export function atendeAUnidade(
  usuario: { papel: string; unidadeIds: readonly string[] },
  unidadeId: string | null | undefined,
): boolean {
  return (
    usuario.papel === 'ADMIN' || vePelaUnidade(usuario.unidadeIds, unidadeId)
  );
}
