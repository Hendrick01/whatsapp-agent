/**
 * Regras do limite de tentativas de login (Fase 14.5, item 5).
 *
 * Puro de proposito: decidir quanto tempo alguem fica bloqueado nao depende do
 * Redis nem do relogio, e e a parte que precisa ser obvia ao ler.
 *
 * A senha da clinica e curta por natureza (equipe pequena, gente que troca de
 * turno), e o login e a unica porta publica do painel alem do webhook. Sem
 * limite, um script tenta senhas o dia inteiro sem deixar rastro util.
 */

export interface PoliticaDeTentativas {
  /** Falhas seguidas na mesma conta antes do bloqueio. */
  maxPorConta: number;
  /** Falhas seguidas vindas do mesmo IP, somando todas as contas. */
  maxPorIp: number;
  /** Tempo que as falhas ficam somando. */
  janelaMinutos: number;
  /** Duracao do primeiro bloqueio. */
  bloqueioMinutos: number;
  /** Teto do bloqueio, ja com a escalada aplicada. */
  bloqueioMaxMinutos: number;
}

/**
 * Tentativas de codigo por desafio de 2FA. Independe da politica de senha: o
 * codigo tem 6 digitos e o desafio dura 5 minutos, entao o que protege aqui e
 * um numero pequeno e fixo — 1 milhao de combinacoes cai rapido se a unica
 * barreira for o relogio.
 */
export const MAX_TENTATIVAS_POR_DESAFIO = 5;

/** Quanto tempo a escalada lembra dos bloqueios anteriores. */
export const MEMORIA_DE_BLOQUEIOS_EM_SEGUNDOS = 24 * 60 * 60;

/**
 * Duracao do proximo bloqueio, dobrando a cada reincidencia dentro de 24h e
 * parando no teto.
 *
 * O primeiro bloqueio e curto porque o caso mais comum e o honesto: alguem
 * errou a senha quatro vezes e vai lembrar dela em quinze minutos. Quem insiste
 * depois de bloqueado nao e mais esse caso, e cada rodada custa o dobro.
 */
export function duracaoDoBloqueioEmSegundos(
  bloqueiosAnteriores: number,
  politica: PoliticaDeTentativas,
): number {
  const fator = 2 ** Math.max(0, bloqueiosAnteriores);
  const minutos = Math.min(
    politica.bloqueioMinutos * fator,
    politica.bloqueioMaxMinutos,
  );

  return Math.round(minutos * 60);
}

/** Segundos ate o fim do bloqueio, arredondados para cima em minutos. */
export function minutosRestantes(segundos: number): number {
  return Math.max(1, Math.ceil(segundos / 60));
}

/**
 * Texto que o painel mostra. Nao diz se a conta existe nem quantas tentativas
 * faltavam: a mesma mensagem serve para e-mail cadastrado e inventado, senao o
 * proprio bloqueio viraria uma forma de descobrir quem trabalha na clinica.
 */
export function mensagemDeBloqueio(segundos: number): string {
  const minutos = minutosRestantes(segundos);

  return `Muitas tentativas de login. Tente novamente em ${minutos} ${
    minutos === 1 ? 'minuto' : 'minutos'
  }.`;
}
