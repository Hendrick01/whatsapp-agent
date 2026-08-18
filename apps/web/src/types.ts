export type Estado = 'up' | 'down';

export interface CheckResult {
  status: Estado;
  latenciaMs: number;
  erro?: string;
  detalhes?: Record<string, unknown>;
}

export interface HealthResponse {
  status: Estado;
  ambiente: string;
  uptimeSegundos: number;
  verificadoEm: string;
  checks: Record<string, CheckResult>;
}

export type PapelUsuario = 'ADMIN' | 'SUPERVISOR' | 'ATENDENTE' | 'DENTISTA';

export interface UsuarioPublico {
  id: string;
  nome: string;
  email: string;
  papel: PapelUsuario;
  ativo: boolean;
  clinicaId: string;
}

export interface Sessao {
  accessToken: string;
  refreshToken: string;
  usuario: UsuarioPublico;
}

export interface LogEntry {
  id: number;
  evento: string;
  detalhe: string;
  em: string;
}

// ---------------------------------------------------------------------------
// Painel de conversas (ETP6) e fila (ETP8/ETP9)
// ---------------------------------------------------------------------------

export type StatusConversa =
  | 'BOT'
  | 'AGUARDANDO'
  | 'EM_ATENDIMENTO'
  | 'ENCERRADA';

export type RemetenteMensagem = 'CLIENTE' | 'BOT' | 'ATENDENTE' | 'SISTEMA';

export type StatusEntrega =
  | 'PENDENTE'
  | 'ENVIADA'
  | 'ENTREGUE'
  | 'LIDA'
  | 'FALHOU'
  | 'INTERNA';

export type StatusFunil =
  | 'NOVO_LEAD'
  | 'EM_ATENDIMENTO'
  | 'ORCAMENTO'
  | 'AGENDADO'
  | 'CONCLUIDO'
  | 'FALTOU'
  | 'PERDIDO';

export interface ResumoDeConversa {
  conversaId: string;
  clienteId: string;
  nome: string | null;
  telefone: string;
  status: StatusConversa;
  etapaBot: string;
  atendenteId: string | null;
  atendenteSugeridoId: string | null;
  naoLidas: number;
  ultimaMensagemEm: string | null;
  ultimaMensagem: string | null;
  origem: string;
}

export interface MensagemDoPainel {
  id: string;
  remetente: RemetenteMensagem;
  tipo: string;
  texto: string | null;
  arquivoNome: string | null;
  arquivoMime: string | null;
  statusEntrega: StatusEntrega;
  erro: string | null;
  usuarioId: string | null;
  enviadaEm: string;
}

export interface DetalheDaConversa {
  conversaId: string;
  status: StatusConversa;
  etapaBot: string;
  atendenteId: string | null;
  assumidaEm: string | null;
  dentroDaJanela: boolean;
  cliente: {
    id: string;
    nome: string | null;
    telefone: string;
    email: string | null;
    idade: number | null;
    cidade: string | null;
    origem: string;
    campanha: string | null;
    tratamento: string | null;
    statusFunil: StatusFunil;
    observacoes: string | null;
    criadoEm: string;
  };
  dentista: { id: string; nome: string; especialidade: string | null } | null;
}

export interface ItemDaFila {
  conversaId: string;
  clienteId: string;
  nome: string | null;
  telefone: string;
  origem: string;
  tratamento: string | null;
  ultimaMensagemEm: string | null;
  naoLidas: number;
  esperandoDesde: string;
  atendenteSugeridoId: string | null;
}

// ---------------------------------------------------------------------------
// Kanban do funil (ETP7)
// ---------------------------------------------------------------------------

export interface CartaoDoFunil {
  clienteId: string;
  nome: string | null;
  telefone: string;
  origem: string;
  tratamento: string | null;
  atualizadoEm: string;
  conversaId: string | null;
  statusConversa: StatusConversa | null;
  atendenteId: string | null;
}

export interface ColunaDoFunil {
  status: StatusFunil;
  total: number;
  cartoes: CartaoDoFunil[];
}

// ---------------------------------------------------------------------------
// Agenda (ETP1)
// ---------------------------------------------------------------------------

export type StatusAgendamento =
  | 'AGENDADO'
  | 'CONFIRMADO'
  | 'ATENDIDO'
  | 'FALTOU'
  | 'CANCELADO';

export interface AgendamentoDoPainel {
  id: string;
  clienteId: string;
  cliente: { nome: string | null; telefone: string };
  dentista: { id: string; nome: string; especialidade: string | null } | null;
  conversaId: string | null;
  inicioEm: string;
  duracaoMinutos: number;
  status: StatusAgendamento;
  procedimento: string | null;
  observacao: string | null;
  valor: number | null;
}

export interface DentistaPublico {
  id: string;
  nome: string;
  especialidade: string | null;
  ativo: boolean;
  usuarioId: string | null;
}

// ---------------------------------------------------------------------------
// Automações (ETP14)
// ---------------------------------------------------------------------------

export interface RegraDeAutomacao {
  nome: string;
  descricao: string;
  /** Template aprovado usado pela regra; null = aviso interno. */
  template: string | null;
  minutos: number;
}

// ---------------------------------------------------------------------------
// Notificações (ETP13)
// ---------------------------------------------------------------------------

export interface ResumoDeAvisos {
  /** Conversas aguardando atendimento na clínica inteira. */
  naFila: number;
  /** Da fila, quantas a distribuição sugeriu para mim (ETP9). */
  sugeridasParaMim: number;
  /** Conversas que assumi e ainda estão abertas. */
  minhasConversas: number;
  /** Mensagens não lidas somadas nas conversas que assumi. */
  minhasNaoLidas: number;
  /** O contador de atendimentos pendentes da ETP13. */
  pendentes: number;
}

// ---------------------------------------------------------------------------
// Dashboard (ETP12)
// ---------------------------------------------------------------------------

export interface LinhaSimples {
  rotulo: string;
  total: number;
}

export interface LinhaDeCidade extends LinhaSimples {
  /** Quantos vieram do DDD porque ninguém preencheu a cidade. */
  estimados: number;
}

export interface LinhaDeAtendente {
  usuarioId: string | null;
  nome: string;
  marcadas: number;
  compareceram: number;
  faltaram: number;
}

export interface LinhaDeDentista {
  dentistaId: string | null;
  nome: string;
  atendidas: number;
  faltas: number;
}

export interface LinhaDeCampanha {
  campanhaId: string;
  nome: string;
  leads: number;
  receita: number;
  investimento: number | null;
  roi: number | null;
}

export interface Metricas {
  periodo: { de: string; ate: string };
  leads: {
    recebidos: number;
    porCampanha: LinhaSimples[];
    porCidade: LinhaDeCidade[];
  };
  atendimento: {
    conversasComHumano: number;
    conversasRespondidas: number;
    taxaDeResposta: number | null;
    tempoMedioPrimeiraRespostaMin: number | null;
    conversasNaMedia: number;
  };
  agenda: {
    agendamentos: number;
    compareceram: number;
    faltaram: number;
    cancelados: number;
    taxaDeComparecimento: number | null;
  };
  conversoes: {
    porAtendente: LinhaDeAtendente[];
    porDentista: LinhaDeDentista[];
  };
  campanhas: LinhaDeCampanha[];
}

export interface CampanhaPublica {
  id: string;
  nome: string;
  canal: string;
  ativa: boolean;
  investimento: number | null;
  leads: number;
}
