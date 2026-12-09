/**
 * Regras de automacao (ETP14).
 *
 * Ficam fixas no codigo por decisao de 2026-08-12: sao poucas e conhecidas, e um
 * motor configuravel por painel so se paga quando cada clinica quiser as suas
 * (versao SaaS). Mudar uma regra aqui exige deploy — e essa e a troca aceita.
 *
 * Este arquivo tem so as decisoes: quais sao as regras, quando disparam e com
 * qual template. Quem consulta o banco e envia e o AutomacoesService.
 */

export type NomeDaRegra =
  | 'AVISO_SEM_RESPOSTA'
  | 'AVISO_SUPERVISAO'
  | 'RETOMAR_ORCAMENTO'
  | 'LEMBRETE_DE_CONSULTA'
  | 'FOLLOWUP_DE_FALTA'
  | 'PESQUISA_DE_SATISFACAO';

export interface Regra {
  nome: NomeDaRegra;
  descricao: string;
  /**
   * Template aprovado na Meta usado pela regra. `null` = a regra nao fala com o
   * paciente (o aviso de fila e interno, para a equipe).
   */
  template: string | null;
  /** Minutos entre o gatilho e o disparo. */
  minutos: number;
}

/**
 * Dez minutos e o numero que a propria ETP14 usa no exemplo ("paciente ficou 10
 * minutos sem resposta -> avisar supervisor").
 */
export const MINUTOS_SEM_RESPOSTA = 10;

/**
 * Segundo degrau (Lote 2): se nem o aviso a equipe resolveu, a supervisao fica
 * sabendo. Os dois prazos contam minutos de expediente, desde o inicio da
 * espera atual.
 */
export const MINUTOS_ATE_SUPERVISAO = 30;

/**
 * O lembrete sai quando a consulta entra nas proximas 24h. Mais cedo o paciente
 * esquece de novo; mais tarde nao sobra tempo de remarcar.
 */
export const HORAS_ANTES_DO_LEMBRETE = 24;

/**
 * Uma hora depois do horario marcado antes de tratar como falta definitiva:
 * paciente atrasado ainda aparece, e o atendente ainda pode corrigir o registro.
 */
export const HORAS_APOS_FALTA = 1;

/** Um dia depois do atendimento — tempo de o paciente ter o que avaliar. */
export const HORAS_ATE_PESQUISA = 24;

export const REGRAS: Regra[] = [
  {
    nome: 'AVISO_SEM_RESPOSTA',
    descricao: `Cliente esperando resposta ha ${MINUTOS_SEM_RESPOSTA} minutos de expediente avisa a equipe`,
    template: null,
    minutos: MINUTOS_SEM_RESPOSTA,
  },
  {
    nome: 'AVISO_SUPERVISAO',
    descricao: `Se a espera chega a ${MINUTOS_ATE_SUPERVISAO} minutos de expediente, avisa a supervisao`,
    template: null,
    minutos: MINUTOS_ATE_SUPERVISAO,
  },
  {
    nome: 'RETOMAR_ORCAMENTO',
    descricao:
      'No dia combinado para retomar um orcamento, avisa a equipe durante o expediente',
    template: null,
    minutos: 0,
  },
  {
    nome: 'LEMBRETE_DE_CONSULTA',
    descricao: `Horario marcado nas proximas ${HORAS_ANTES_DO_LEMBRETE}h recebe lembrete`,
    template: 'lembrete_consulta',
    minutos: HORAS_ANTES_DO_LEMBRETE * 60,
  },
  {
    nome: 'FOLLOWUP_DE_FALTA',
    descricao: 'Cliente que faltou recebe convite para remarcar',
    template: 'retorno_falta',
    minutos: HORAS_APOS_FALTA * 60,
  },
  {
    nome: 'PESQUISA_DE_SATISFACAO',
    descricao: `Cliente atendido recebe pesquisa ${HORAS_ATE_PESQUISA}h depois`,
    template: 'pesquisa_satisfacao',
    minutos: HORAS_ATE_PESQUISA * 60,
  },
];

export const minutosEmMs = (minutos: number): number => minutos * 60 * 1000;

/**
 * Parametros de cada template, na ordem dos placeholders {{1}}, {{2}}...
 * registrados na Meta. Errar a ordem aqui manda o nome do paciente para o campo
 * da data, entao a montagem fica em um lugar so, ao lado do texto de referencia.
 */
export const parametros = {
  /** "Ola, {{1}}! Passando para lembrar da sua consulta amanha, {{2}}, na {{3}}." */
  lembrete: (nome: string, quando: string, clinica: string): string[] => [
    nome,
    quando,
    clinica,
  ],
  /** "Ola, {{1}}. Sua consulta de {{2}} ficou em aberto. Quer remarcar?" */
  falta: (nome: string, quando: string): string[] => [nome, quando],
  /** "Ola, {{1}}! Como foi seu atendimento na {{2}}?" */
  pesquisa: (nome: string, clinica: string): string[] => [nome, clinica],
};

/** Primeiro nome, que e como a clinica fala com o paciente no WhatsApp. */
export function primeiroNome(nome: string | null, telefone: string): string {
  const limpo = nome?.trim();

  if (!limpo) {
    return telefone;
  }

  return limpo.split(/\s+/)[0];
}
