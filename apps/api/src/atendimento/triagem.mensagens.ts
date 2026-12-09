import { BotaoResposta, ItemLista } from '../whatsapp/meta-api.client';

/**
 * Textos e opcoes fixos da triagem (ETP11).
 *
 * Desde o Lote 3 a clinica edita pelo painel os textos do bot, a lista de
 * servicos e o rotulo da lista (`roteiro/roteiro.ts`); a lista daqui e o
 * padrao de quem ainda nao editou. O consentimento continua so no codigo: e a
 * prova do aceite informado (ETP15), e mudar o que o paciente aceita e decisao
 * juridica.
 */

/**
 * Lista de partida para empresa nova (Lote 7): assuntos que servem a qualquer
 * ramo. A empresa troca pelos servicos dela no card do roteiro.
 */
export const SERVICOS_GERAIS: ItemLista[] = [
  { id: 'assunto_orcamento', titulo: 'Orçamento ou compra' },
  {
    id: 'assunto_duvida',
    titulo: 'Tirar uma dúvida',
    descricao: 'Sobre um produto, serviço ou horário',
  },
  {
    id: 'assunto_pedido',
    titulo: 'Pedido já feito',
    descricao: 'Acompanhar, trocar ou cancelar',
  },
  { id: 'assunto_outro', titulo: 'Outro assunto' },
];

export const ROTULO_LISTA_GERAL = 'Ver opções';

/**
 * Servicos da clinica odontologica ("serviços disponíveis" da ETP11). Desde o
 * Lote 7 so valem para quem ja usava o produto antes dele (modelo ODONTOLOGIA).
 *
 * Nao existe opcao de urgencia/emergencia de proposito: a ETP1 decidiu que a v1
 * nao faz triagem de gravidade, e quem avalia isso e o atendente humano ao ler a
 * conversa. Uma opcao "Dor/Emergência" aqui criaria a expectativa de prioridade
 * que o sistema ainda nao entrega.
 */
export const SERVICOS_ODONTOLOGIA: ItemLista[] = [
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

export const ROTULO_LISTA_ODONTOLOGIA = 'Ver serviços';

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

export const IDADE_MINIMA = 1;
export const IDADE_MAXIMA = 120;

/**
 * Cada texto de consentimento que o bot ja pediu, pela versao (Lote 7). O
 * cliente guarda a versao que aceitou, e e por ela que se prova o que foi
 * aceito: texto publicado nao muda nem sai daqui. Mudar o texto e criar uma
 * versao nova e apontar VERSAO_DO_CONSENTIMENTO para ela.
 *
 * Cada texto diz o que sera guardado, para que e por quanto tempo — sem isso o
 * aceite nao e informado, e a LGPD trata consentimento generico como se nao
 * existisse. Curto de proposito: e um WhatsApp, nao um termo de uso, e texto
 * longo faz o cliente sair da conversa.
 */
export const CONSENTIMENTOS: Readonly<Record<number, (empresa: string) => string>> = {
  /** Fase 14 ate o Lote 6, quando o produto so atendia clinicas. */
  1: (empresa) =>
    `Antes de continuar: para te atender, a ${empresa} vai guardar seu nome, telefone e o tratamento que você procura, ` +
    'usados apenas no seu atendimento e nunca vendidos a terceiros. ' +
    'Você pode pedir a exclusão dos seus dados a qualquer momento por aqui mesmo. Você concorda?',
  /** Lote 7: serve a qualquer ramo. */
  2: (empresa) =>
    `Antes de continuar: para te atender, a ${empresa} vai guardar seu nome, telefone e o assunto da conversa, ` +
    'usados apenas no seu atendimento e nunca vendidos a terceiros. ' +
    'Você pode pedir a exclusão dos seus dados a qualquer momento por aqui mesmo. Você concorda?',
};

/** Versao do texto que o bot pede hoje; e a que fica gravada no aceite. */
export const VERSAO_DO_CONSENTIMENTO = 2;

export const Textos = {
  /** Pedido de consentimento, na versao em uso (ver CONSENTIMENTOS). */
  consentimento: (empresa: string): string =>
    CONSENTIMENTOS[VERSAO_DO_CONSENTIMENTO](empresa),

  consentimentoRecusado: (empresa: string): string =>
    'Tudo bem, sem problema. Sem esses dados não conseguimos seguir com o atendimento por aqui, ' +
    `então vou encerrar esta conversa e apagar seu cadastro. Se mudar de ideia, é só chamar a ${empresa} de novo.`,

  consentimentoInvalido: (): string =>
    'Toque em "Aceito" ou "Não aceito" para eu poder seguir.',
} as const;
