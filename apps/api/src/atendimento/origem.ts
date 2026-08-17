import { CanalCampanha } from '@prisma/client';
import { EventoMensagemRecebida } from '../whatsapp/payload';

/**
 * Atribuicao de origem do lead (ETP10).
 *
 * Ordem de confianca, definida na ETP10:
 *   1. `referral` do webhook — a Meta manda os dados do anuncio no evento de
 *      Click-to-WhatsApp. E a fonte principal porque nao depende do usuario.
 *   2. Parametros UTM no texto da primeira mensagem — vem de landing page antes
 *      do WhatsApp, com mais detalhe de campanha.
 *   3. Palavra-chave no texto do link `wa.me/...?text=FACEBOOK` — fallback, ja
 *      que o usuario pode editar ou apagar o texto antes de enviar.
 *   4. Nada disso: rotulo unico "Organico" (travado em 2026-08-12), sem
 *      sub-distinguir perfil, indicacao ou busca organica.
 *
 * Funcao pura: nao toca banco. Quem transforma isso em campanha e o
 * IdentificacaoService.
 */

export const ROTULO_ORGANICO = 'Orgânico';

/** Nome da campanha default criada pelo seed para todo lead sem anuncio. */
export const CAMPANHA_ORGANICA = 'Orgânico';

export type FonteDaOrigem = 'REFERRAL' | 'UTM' | 'TEXTO_LINK' | 'ORGANICO';

export interface OrigemResolvida {
  /** Rotulo legivel guardado em `clientes.origem`. */
  rotulo: string;
  /** Como a origem foi determinada — util no log e na auditoria de atribuicao. */
  fonte: FonteDaOrigem;
  canal: CanalCampanha;
  /**
   * Identidade da campanha, quando existe uma. `TEXTO_LINK` fica de fora de
   * proposito: um `?text=FACEBOOK` diz o canal, mas nao qual campanha, e inventar
   * uma campanha por canal sujaria o ROI da ETP12 com um agrupamento falso.
   */
  campanha?: {
    nome: string;
    anuncioId?: string;
    utmSource?: string;
    utmMedium?: string;
    utmCampaign?: string;
  };
}

const ROTULOS: Record<CanalCampanha, string> = {
  [CanalCampanha.FACEBOOK]: 'Facebook',
  [CanalCampanha.INSTAGRAM]: 'Instagram',
  [CanalCampanha.GOOGLE]: 'Google',
  [CanalCampanha.ORGANICO]: ROTULO_ORGANICO,
};

const ORGANICA: OrigemResolvida = {
  rotulo: ROTULO_ORGANICO,
  fonte: 'ORGANICO',
  canal: CanalCampanha.ORGANICO,
};

/** Deduz o canal a partir de uma url ou de um `utm_source`. */
function canalDe(valor: string | undefined): CanalCampanha | undefined {
  if (!valor) {
    return undefined;
  }

  const texto = valor.toLowerCase();

  if (texto.includes('instagram') || /\big\b/.test(texto)) {
    return CanalCampanha.INSTAGRAM;
  }

  if (texto.includes('facebook') || /\bfb\b/.test(texto)) {
    return CanalCampanha.FACEBOOK;
  }

  if (texto.includes('google') || texto.includes('adwords')) {
    return CanalCampanha.GOOGLE;
  }

  return undefined;
}

function primeiroTexto(...valores: unknown[]): string | undefined {
  for (const valor of valores) {
    if (typeof valor === 'string' && valor.trim()) {
      return valor.trim();
    }
  }

  return undefined;
}

function deReferral(
  referral: Record<string, unknown>,
): OrigemResolvida | undefined {
  const anuncioId = primeiroTexto(referral.source_id);

  if (!anuncioId) {
    return undefined;
  }

  // `source_url` costuma trazer o dominio (fb.me, instagram.com); sem ele,
  // Facebook e o palpite razoavel para Click-to-WhatsApp.
  const canal =
    canalDe(primeiroTexto(referral.source_url, referral.source_type)) ??
    CanalCampanha.FACEBOOK;

  const nome =
    primeiroTexto(referral.headline, referral.body) ?? `Anuncio ${anuncioId}`;

  return {
    rotulo: ROTULOS[canal],
    fonte: 'REFERRAL',
    canal,
    campanha: { nome, anuncioId },
  };
}

function deUtm(texto: string): OrigemResolvida | undefined {
  const parametros = new Map<string, string>();

  for (const [, chave, valor] of texto.matchAll(
    /\b(utm_[a-z]+)\s*=\s*([^\s&]+)/gi,
  )) {
    parametros.set(chave.toLowerCase(), decodeURIComponent(valor));
  }

  const utmSource = parametros.get('utm_source');
  const utmCampaign = parametros.get('utm_campaign');
  const utmMedium = parametros.get('utm_medium');

  if (!utmSource && !utmCampaign) {
    return undefined;
  }

  const canal = canalDe(utmSource) ?? CanalCampanha.ORGANICO;
  const nome = utmCampaign ?? utmSource ?? '';

  return {
    rotulo: ROTULOS[canal],
    fonte: 'UTM',
    canal,
    campanha: { nome, utmSource, utmMedium, utmCampaign },
  };
}

function deTextoDoLink(texto: string): OrigemResolvida | undefined {
  const canal = canalDe(texto);

  if (!canal || canal === CanalCampanha.ORGANICO) {
    return undefined;
  }

  return { rotulo: ROTULOS[canal], fonte: 'TEXTO_LINK', canal };
}

export function resolverOrigem(evento: EventoMensagemRecebida): OrigemResolvida {
  if (evento.referral) {
    const origem = deReferral(evento.referral);

    if (origem) {
      return origem;
    }
  }

  const texto = evento.texto?.trim();

  if (texto) {
    return deUtm(texto) ?? deTextoDoLink(texto) ?? ORGANICA;
  }

  return ORGANICA;
}
