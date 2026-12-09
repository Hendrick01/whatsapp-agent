import { BotaoResposta, ItemLista } from '../whatsapp/meta-api.client';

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

/**
 * Consentimento LGPD (ETP15). Vem como botao e nao como texto livre pelo mesmo
 * motivo da lista de servicos: "pode" e "ok" e "acho que sim" nao formam um
 * aceite que a clinica consiga provar depois.
 */
export const BOTOES_CONSENTIMENTO: BotaoResposta[] = [
  { id: 'lgpd_aceito', titulo: 'Aceito' },
  { id: 'lgpd_recusado', titulo: 'Não aceito' },
];

export const ID_CONSENTIMENTO_ACEITO = 'lgpd_aceito';
export const ID_CONSENTIMENTO_RECUSADO = 'lgpd_recusado';

export function servicoPorId(id: string | undefined): ItemLista | undefined {
  return id ? SERVICOS.find((servico) => servico.id === id) : undefined;
}

export const IDADE_MINIMA = 1;
export const IDADE_MAXIMA = 120;

export const Textos = {
  saudacao: (clinica: string): string =>
    `Olá! Aqui é o atendimento da ${clinica}. ` +
    'Vou fazer duas perguntas rápidas para já encaminhar você ao atendente certo.',

  /**
   * Pedido de consentimento. Diz o que sera guardado, para que e por quanto
   * tempo — sem isso o aceite nao e informado, e a LGPD trata consentimento
   * generico como se nao existisse. Curto de proposito: e um WhatsApp, nao um
   * termo de uso, e texto longo faz o paciente sair da conversa.
   */
  consentimento: (clinica: string): string =>
    `Antes de continuar: para te atender, a ${clinica} vai guardar seu nome, telefone e o tratamento que você procura, ` +
    'usados apenas no seu atendimento e nunca vendidos a terceiros. ' +
    'Você pode pedir a exclusão dos seus dados a qualquer momento por aqui mesmo. Você concorda?',

  consentimentoRecusado: (clinica: string): string =>
    'Tudo bem, sem problema. Sem esses dados não conseguimos seguir com o atendimento por aqui, ' +
    `então vou encerrar esta conversa e apagar seu cadastro. Se mudar de ideia, é só chamar a ${clinica} de novo.`,

  consentimentoInvalido: (): string =>
    'Toque em "Aceito" ou "Não aceito" para eu poder seguir.',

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
    'Não consegui identificar o serviço. Toque em "Ver serviços" e escolha uma opção, ou escreva só o nome dele (por exemplo: implante).',

  /** Paciente que volta e e sugerido a quem o atendeu (Lote 2). */
  retornoAoAtendente: (atendente: string): string =>
    `Oi de novo! Sua mensagem já foi para ${atendente}, que te atendeu da última vez. É só aguardar por aqui.`,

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
