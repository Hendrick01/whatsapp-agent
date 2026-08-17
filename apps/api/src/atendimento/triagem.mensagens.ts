import { ItemLista } from '../whatsapp/meta-api.client';

/**
 * Textos e opcoes da triagem (ETP11).
 *
 * Ficam num arquivo so, e nao espalhados pelo servico, porque sao o roteiro que a
 * clinica vai querer revisar. Em v1 sao fixos no codigo, na mesma linha da decisao
 * de manter as automacoes da ETP14 hardcoded — configuracao pelo painel fica para
 * a versao SaaS.
 */

/**
 * Servicos oferecidos na lista de triagem ("serviços disponíveis" da ETP11).
 *
 * Nao existe opcao de urgencia/emergencia de proposito: a ETP1 decidiu que a v1
 * nao faz triagem de gravidade, e quem avalia isso e o atendente humano ao ler a
 * conversa. Uma opcao "Dor/Emergência" aqui criaria a expectativa de prioridade
 * que o sistema ainda nao entrega.
 */
export const SERVICOS: ItemLista[] = [
  { id: 'trat_limpeza', titulo: 'Limpeza e prevenção' },
  { id: 'trat_restauracao', titulo: 'Restauração / cárie' },
  { id: 'trat_canal', titulo: 'Tratamento de canal' },
  { id: 'trat_extracao', titulo: 'Extração / siso' },
  { id: 'trat_implante', titulo: 'Implante' },
  { id: 'trat_protese', titulo: 'Prótese / dentadura' },
  { id: 'trat_ortodontia', titulo: 'Aparelho / ortodontia' },
  { id: 'trat_clareamento', titulo: 'Clareamento' },
  { id: 'trat_outro', titulo: 'Outro assunto' },
];

export const ROTULO_LISTA = 'Ver serviços';

export function servicoPorId(id: string | undefined): ItemLista | undefined {
  return id ? SERVICOS.find((servico) => servico.id === id) : undefined;
}

export const IDADE_MINIMA = 1;
export const IDADE_MAXIMA = 120;

export const Textos = {
  saudacao: (clinica: string): string =>
    `Olá! Aqui é o atendimento da ${clinica}. ` +
    'Vou fazer duas perguntas rápidas para já encaminhar você ao atendente certo.',

  perguntaNome: (): string => 'Como você prefere ser chamado(a)?',

  perguntaIdade: (nome?: string): string =>
    `${nome ? `Obrigado, ${nome}! ` : ''}Qual a sua idade?`,

  perguntaServico: (nome?: string): string =>
    `${nome ? `${nome}, ` : ''}qual desses serviços você procura?`,

  idadeInvalida: (): string =>
    `Não consegui entender a idade. Pode responder apenas com o número? (entre ${IDADE_MINIMA} e ${IDADE_MAXIMA})`,

  nomeInvalido: (): string =>
    'Não entendi o nome. Pode escrever apenas como prefere ser chamado(a)?',

  servicoInvalido: (): string =>
    'Toque no botão da lista para escolher uma das opções — assim eu registro direitinho.',

  handoff: (nome?: string): string =>
    `${nome ? `Pronto, ${nome}! ` : 'Pronto! '}` +
    'Já registrei suas informações e estou transferindo você para um atendente da nossa equipe. É só aguardar aqui neste chat.',

  /** Usada quando o paciente insiste em nao usar a lista: melhor humano que loop. */
  handoffSemTriagem: (): string =>
    'Sem problema — vou te passar para um atendente da nossa equipe agora. É só aguardar aqui neste chat.',

  /**
   * Fora do horario o bot informa o retorno e encerra (ETP11). Sem horario
   * calculavel, a mensagem omite a promessa em vez de inventar uma.
   */
  foraDeHorario: (clinica: string, retorno?: string): string =>
    `Olá! Recebi sua mensagem, mas o atendimento da ${clinica} está fechado agora. ` +
    (retorno
      ? `Nossa equipe volta ${retorno} — é só me escrever de novo nesse horário que eu já te encaminho.`
      : 'É só me escrever de novo no horário comercial que eu já te encaminho.'),
} as const;
