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
  /** Verificacao em duas etapas ligada (ETP15). */
  doisFatoresAtivo: boolean;
  /** Gestor que precisa ativar o 2FA antes de usar o resto do painel. */
  precisa2fa: boolean;
  /** Está com senha temporária: precisa trocá-la antes de usar o painel. */
  deveTrocarSenha: boolean;
  /** Unidades que a pessoa atende (Lote 5). Vazio = todas. */
  unidadeIds: string[];
  /** Operador da plataforma (Lote 8): ve a area Plataforma. */
  operador: boolean;
}

/** Roteiro padrao do bot com que a empresa nasce (Lote 7). */
export type ModeloDoRoteiro = 'GERAL' | 'ODONTOLOGIA';

/** Empresa como o operador da plataforma a ve (Lote 8). */
export interface EmpresaDaPlataforma {
  id: string;
  nome: string;
  slug: string;
  ativa: boolean;
  modeloDoRoteiro: ModeloDoRoteiro;
  criadoEm: string;
  usuariosAtivos: number;
  whatsapp: {
    phoneNumberId: string | null;
    wabaId: string | null;
    /** Se a empresa tem token proprio; o valor nunca chega ao painel. */
    tokenProprio: boolean;
  };
  /**
   * Teto do custo da Meta no mês só desta empresa (Lote 9). Nulo = vale o
   * padrão da plataforma; 0 = sem aviso.
   */
  tetoCustoMetaMes: number | null;
  /** Lado a lado com a plataforma anterior desde quando (Lote 10). */
  ladoALadoDesde: string | null;
}

/** Uso e custo de uma empresa num mês (Lote 9). */
export interface UsoDaEmpresa {
  id: string;
  nome: string;
  slug: string;
  ativa: boolean;
  fusoHorario: string;
  /** O mês no relógio da empresa: `[de, ate)`. */
  periodo: { de: string; ate: string };
  conversas: number;
  mensagens: { recebidas: number; enviadas: number; falharam: number };
  custo: {
    cobradas: number;
    gratuitas: number;
    porCategoria: LinhaDeCusto[];
    total: number;
    incompleto: boolean;
    /** Aceitas pela Meta e ainda sem a informação de cobrança. */
    aguardandoMeta: number;
  };
  teto: { valor: number | null; proprio: boolean; acima: boolean };
}

export interface UsoDoMes {
  /** AAAA-MM */
  mes: string;
  precos: Record<string, number>;
  /** Teto de quem não tem um próprio; null = sem aviso. */
  tetoPadrao: number | null;
  empresas: UsoDaEmpresa[];
  total: {
    conversas: number;
    recebidas: number;
    enviadas: number;
    falharam: number;
    cobradas: number;
    gratuitas: number;
    aguardandoMeta: number;
    custo: number;
    incompleto: boolean;
    acimaDoTeto: number;
  };
}

export interface NovaEmpresa {
  nome: string;
  slug?: string;
  modeloDoRoteiro: ModeloDoRoteiro;
  adminNome: string;
  adminEmail: string;
}

/** O que muda no WhatsApp da empresa. Ausente nao mexe; `null` desliga. */
export interface LigacaoDoWhatsapp {
  phoneNumberId?: string | null;
  wabaId?: string | null;
  accessToken?: string;
  removerToken?: boolean;
}

/** Uma linha da conferencia com a Meta (Lote 1, por empresa no Lote 8). */
export interface ItemDaConferencia {
  nivel: 'ok' | 'info' | 'aviso' | 'erro';
  texto: string;
}

export interface EmpresaCriada {
  empresa: EmpresaDaPlataforma;
  admin: { nome: string; email: string; senhaProvisoria: string };
}

/**
 * Usuário como a tela da equipe recebe: com o bloqueio por tentativas de login
 * (Fase 14.5), que vive no contador do servidor e não no cadastro.
 */
export interface UsuarioDaEquipe extends UsuarioPublico {
  /** Segundos restantes do bloqueio; 0 quando a conta está livre. */
  bloqueadoPorSegundos: number;
}

/**
 * Sessao como ela chega do servidor desde a Fase 14: sem o refresh token, que
 * agora vive em cookie httpOnly e nao e mais visivel para o JavaScript (ETP15).
 */
export interface Sessao {
  accessToken: string;
  usuario: UsuarioPublico;
}

/** Login de gestor com 2FA: falta o codigo do aplicativo. */
export interface DesafioDeSegundoFator {
  desafio: string;
  expiraEmSegundos: number;
}

export type ResultadoDeLogin =
  | { tipo: 'sessao'; sessao: Sessao }
  | { tipo: 'desafio'; desafio: DesafioDeSegundoFator };

// ---------------------------------------------------------------------------
// Configuração da clínica — Fase 14.5
// ---------------------------------------------------------------------------

/** Janela de atendimento em horário local, `HH:MM`. */
export interface JanelaAtendimento {
  inicio: string;
  fim: string;
}

/** Chave = dia ISO da semana (1 = segunda … 7 = domingo). Dia ausente = fechado. */
export type HorarioAtendimento = Record<string, JanelaAtendimento[]>;

/** Feriados da clínica (Lote 1): o bot trata o dia inteiro como fechado. */
export interface FeriadosDaClinica {
  nacionais: boolean;
  carnaval: boolean;
  corpusChristi: boolean;
  /** `MM-DD` (todo ano) ou `AAAA-MM-DD` (uma vez só). */
  fechada: string[];
  /** Feriados em que a clínica abre mesmo assim, no mesmo formato. */
  abre: string[];
}

/** Unidade de uma clínica com mais de um endereço (Lote 5). */
export interface Unidade {
  id: string;
  /** Título na lista do WhatsApp: até 24 caracteres. */
  nome: string;
  /** Vai no texto do link da unidade; minúsculo, sem acento. */
  codigo: string;
  endereco: string | null;
  latitude: number | null;
  longitude: number | null;
  ativa: boolean;
  ordem: number;
}

/** Resposta pronta chamada com /atalho no composer (Lote 2). */
export interface RespostaRapida {
  id: string;
  /** Sem a barra, minúsculo e sem acento. */
  atalho: string;
  texto: string;
  atualizadoEm: string;
}

/**
 * Chaves liga/desliga por clínica (Lote 2). As chaves vêm da API; a tela só
 * conhece os rótulos.
 */
export type RecursosDaClinica = Record<string, boolean>;

export interface ConfiguracaoDaClinica {
  id: string;
  nome: string;
  fusoHorario: string;
  horarioAtendimento: HorarioAtendimento;
  /** `true` quando o que vale é o padrão, e não algo que alguém configurou. */
  horarioPadrao: boolean;
  feriados: FeriadosDaClinica;
  /** Próximos dias fechados por feriado, `AAAA-MM-DD`. */
  proximosFeriados: Array<{ data: string; nome: string }>;
  recursos: RecursosDaClinica;
  metaPhoneNumberId: string | null;
  metaWabaId: string | null;
  /** Quem responde pelos dados dos clientes (Lote 11). */
  controlador: ControladorDaEmpresa;
}

/**
 * A empresa como controladora dos dados dos clientes (LGPD): vai na resposta
 * a quem pede os próprios dados (Lote 11).
 */
export interface ControladorDaEmpresa {
  razaoSocial: string | null;
  /** CPF ou CNPJ já formatado. */
  documento: string | null;
  encarregadoNome: string | null;
  contato: string | null;
  /** O que falta, em palavras: "razão social", "encarregado"... */
  faltando: string[];
}

// ---------------------------------------------------------------------------
// Templates da Meta (ETP2/ETP14) — Fase 14.5
// ---------------------------------------------------------------------------

export type CategoriaTemplate = 'MARKETING' | 'UTILITY' | 'AUTHENTICATION';

export type StatusAprovacaoMeta =
  | 'PENDENTE'
  | 'APROVADO'
  | 'REJEITADO'
  | 'PAUSADO'
  | 'DESATIVADO';

export interface TemplateDoPainel {
  id: string;
  nome: string;
  /** Nome exato registrado na Meta, quando diferente do interno. */
  metaTemplateName: string | null;
  categoria: CategoriaTemplate;
  status: StatusAprovacaoMeta;
  idioma: string;
  texto: string;
  /** Quantos valores o envio precisa mandar, derivado do texto. */
  parametros: number;
  /** Usado por uma automação da ETP14: nome e formato travados. */
  usadoPorAutomacao: boolean;
  /** Último motivo que a Meta informou pelo webhook (rejeição, pausa...). */
  metaMotivo: string | null;
  /** Utilidade com cara de oferta, que a Meta pode cobrar como marketing (Lote 4). */
  avisoDeCategoria: string | null;
  /** Quando a Meta mandou a última notificação aplicada. */
  metaAtualizadoEm: string | null;
  atualizadoEm: string;
}

// ---------------------------------------------------------------------------
// LGPD e seguranca (ETP15)
// ---------------------------------------------------------------------------

export interface SituacaoDoSegundoFator {
  ativo: boolean;
  obrigatorio: boolean;
  codigosRestantes: number;
}

export interface CadastroDeSegundoFator {
  segredo: string;
  uri: string;
  qrCode: string;
}

export interface LogDeAuditoria {
  id: string;
  usuarioEmail: string | null;
  usuarioPapel: PapelUsuario | null;
  acao: string;
  recurso: string;
  recursoId: string | null;
  statusHttp: number;
  manutencao: boolean;
  detalhes: { campos?: string[]; filtros?: string[] } | null;
  ip: string | null;
  criadoEm: string;
}

/** Quem pode ser o titular de um pedido (Lote 11). */
export interface ClienteDoPedido {
  id: string;
  nome: string | null;
  telefone: string;
  cadastradoEm: string;
  etapa: string;
}

export interface BuscaDeTitular {
  clientes: ClienteDoPedido[];
  /** A busca por nome não olhou todos os cadastros: o telefone acha. */
  buscaPorNomeLimitada: boolean;
}

export interface SituacaoLgpd {
  total: number;
  anonimizados: number;
  semConsentimento: number;
  recusaram: number;
  prazos: {
    leadMeses: number;
    pacienteMeses: number;
    recusaDias: number;
  };
}

export interface AcessoDeManutencao {
  id: string;
  motivo: string;
  email: string;
  concedidoPor: string;
  criadoEm: string;
  expiraEm: string;
  encerradoEm: string | null;
  ativo: boolean;
  requisicoes: number;
}

export interface ConcessaoDeManutencao {
  id: string;
  email: string;
  senha: string;
  expiraEm: string;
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
  /** Unidade da conversa (Lote 5); nula em clínica de uma unidade só. */
  unidade: string | null;
}

export interface MensagemDoPainel {
  id: string;
  remetente: RemetenteMensagem;
  tipo: string;
  texto: string | null;
  arquivoNome: string | null;
  arquivoMime: string | null;
  /** O arquivo já está no servidor; falso enquanto o download não terminou. */
  arquivoDisponivel: boolean;
  /** Transcrição do áudio do paciente, só para a equipe (Lote 3). */
  transcricao?: string | null;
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
  /** Unidade que atende a conversa (Lote 5). */
  unidade: { id: string; nome: string } | null;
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
    /** Consentimento LGPD (ETP15), pedido pelo bot no inicio da triagem. */
    consentimentoEm: string | null;
    /** Versao do texto de consentimento aceito (Lote 7). */
    consentimentoVersao: number | null;
    consentimentoRecusadoEm: string | null;
    anonimizadoEm: string | null;
  };
  dentista: { id: string; nome: string; especialidade: string | null } | null;
  /** Historico trazido de outra plataforma (Lote 10). */
  antesDaTroca?: { mensagens: number; origem: string } | null;
}

/** Mensagem da plataforma anterior, so leitura (Lote 10). */
export interface MensagemAntesDaTroca {
  id: string;
  doCliente: boolean;
  autor: string | null;
  texto: string;
  enviadaEm: string;
}

export interface AntesDaTroca {
  total: number;
  origem: string | null;
  mensagens: MensagemAntesDaTroca[];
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
  /** Unidade da conversa (Lote 5). */
  unidade: string | null;
}

// ---------------------------------------------------------------------------
// Kanban do funil (ETP7)
// ---------------------------------------------------------------------------

/** Por que o lead foi perdido (Lote 2). */
export type MotivoPerda =
  | 'PRECO'
  | 'PAGAMENTO'
  | 'OUTRA_CLINICA'
  | 'PAROU_DE_RESPONDER'
  | 'DESISTIU'
  | 'OUTRO';

/** O que acompanha a mudança de coluna (Lote 2). */
export interface DetalhesDaMudanca {
  /** `AAAA-MM-DD`; `null` limpa. Só em Orçamento. */
  retomarEm?: string | null;
  /** Obrigatório indo para Perdido. */
  motivoPerda?: MotivoPerda;
}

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
  /** Orçamento: dia combinado para retomar o contato, `AAAA-MM-DD`. */
  retomarEm: string | null;
  /** Só em Perdido. */
  motivoPerda: MotivoPerda | null;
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

/** Custo das mensagens na Meta (Lote 1). */
export interface LinhaDeCusto {
  /** Categoria como a Meta manda: marketing, utility, service... */
  categoria: string;
  mensagens: number;
  /** Reais por mensagem; null = categoria sem preço configurado. */
  precoUnitario: number | null;
  total: number | null;
}

/** Resumo do dia para a supervisão (Lote 2). */
export interface ResumoDoDia {
  /** `AAAA-MM-DD`, no calendário da clínica. */
  dia: string;
  periodo: { de: string; ate: string };
  /** O dia ainda não acabou: números parciais. */
  parcial: boolean;
  leadsNovos: number;
  atendimento: Metricas['atendimento'];
  agenda: Metricas['agenda'];
  equipe: {
    usuarioId: string;
    nome: string;
    respostas: number;
    conversas: number;
  }[];
  perdas: {
    total: number;
    porMotivo: { motivo: MotivoPerda | null; total: number }[];
  };
  orcamentos: { abertos: number; paraRetomar: number };
  /** Retrato de agora, não do dia. */
  esperandoAgora: { conversas: number; desde: string | null };
}

export interface CustoMeta {
  periodo: { de: string; ate: string };
  cobradas: number;
  gratuitas: number;
  porCategoria: LinhaDeCusto[];
  total: number;
  /** Alguma categoria cobrada sem preço: o total está abaixo do real. */
  incompleto: boolean;
  mesAtual: {
    de: string;
    total: number;
    limite: number | null;
    acimaDoLimite: boolean;
  };
  precos: Record<string, number>;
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
    /** Em minutos de expediente, desde que a conversa pediu gente (Lote 2). */
    tempoMedioPrimeiraRespostaMin: number | null;
    conversasNaMedia: number;
    prazoPrimeiraRespostaMin: number;
    respondidasNoPrazo: number;
    /** Inclui no denominador as que nunca foram respondidas (Lote 2). */
    taxaNoPrazo: number | null;
    aindaNoPrazo: number;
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

// Roteiro do bot (Lote 3)

export type VariavelDoTexto =
  | 'empresa'
  | 'nome'
  | 'atendente'
  | 'retorno'
  | 'rotuloLista'
  | 'idadeMinima'
  | 'idadeMaxima'
  | 'unidade'
  | 'endereco'
  | 'km';

export type ChaveDeTexto =
  | 'saudacao'
  | 'perguntaNome'
  | 'perguntaIdade'
  | 'perguntaServico'
  | 'nomeInvalido'
  | 'idadeInvalida'
  | 'servicoInvalido'
  | 'perguntaUnidade'
  | 'unidadeInvalida'
  | 'unidadePelaLocalizacao'
  | 'handoff'
  | 'handoffSemTriagem'
  | 'handoffForaDeHorario'
  | 'retornoAoAtendente';

export interface ServicoDoRoteiro {
  id?: string;
  titulo: string;
  descricao?: string;
}

export interface RoteiroDoBot {
  textos: Record<ChaveDeTexto, string>;
  servicos: ServicoDoRoteiro[];
  rotuloLista: string;
  /** Lote 7: a triagem pergunta a idade? */
  perguntarIdade: boolean;
}

export interface DefinicaoDeTexto {
  chave: ChaveDeTexto;
  rotulo: string;
  quando: string;
  variaveis: VariavelDoTexto[];
  maximo: number;
}

export interface RoteiroPublico {
  numero: number | null;
  roteiro: RoteiroDoBot;
  padrao: RoteiroDoBot;
  definicoes: DefinicaoDeTexto[];
  limites: {
    servicosMaximos: number;
    tituloMaximo: number;
    descricaoMaxima: number;
    rotuloListaMaximo: number;
  };
  fixos: {
    nomeDaClinica: string;
    consentimento: string;
    botoesConsentimento: string[];
  };
}

export interface VersaoDoRoteiro {
  numero: number;
  criadoEm: string;
  autor: string | null;
  restauradaDe: number | null;
  mudancas: string[];
}

export interface ProblemaDoRoteiro {
  campo: string;
  mensagem: string;
}

// Assistente de IA (Lote 3)

export type ModoDoAssistente = 'DESLIGADO' | 'SOMBRA' | 'COPILOTO' | 'SOZINHA';

export type AssuntoDoAssistente =
  | 'endereco'
  | 'horario'
  | 'convenios'
  | 'pagamento';

export type TomDaSecretaria = 'CORDIAL' | 'FORMAL' | 'DESCONTRAIDO';

/** Lote 6: o que a empresa faz e o tom; o resto a secretária aprende. */
export interface PerfilDaSecretaria {
  ramo: string;
  tom: TomDaSecretaria;
}

export type TipoDeConhecimento =
  | 'PRODUTO'
  | 'SERVICO'
  | 'PERGUNTA'
  | 'POLITICA'
  | 'OUTRO';

/** O que a secretária de IA sabe da empresa (Lote 6). */
export interface Conhecimento {
  id: string;
  tipo: TipoDeConhecimento;
  titulo: string;
  conteudo: string;
  palavrasChave: string[];
  ativo: boolean;
  /** No modo sozinha, este texto pode sair como está. */
  respondeSozinha: boolean;
  origem: 'MANUAL' | 'CORRECAO' | 'FATO_ANTIGO';
  atualizadoEm: string;
}

export interface DadosDoConhecimento {
  tipo?: TipoDeConhecimento;
  titulo?: string;
  conteudo?: string;
  palavrasChave?: string[];
  ativo?: boolean;
  respondeSozinha?: boolean;
  /** Só na criação, pelo "Ensinar isso". */
  sugestaoId?: string;
}

/** "Ensinar isso": a resposta da equipe, sem dado do cliente, para revisar. */
export interface RascunhoDeConhecimento {
  tipo: TipoDeConhecimento;
  titulo: string;
  conteudo: string;
  palavrasChave: string[];
  avisos: string[];
}

/** Pergunta de teste no painel (Lote 6): nada é enviado nem gravado. */
export interface ResultadoDoTeste {
  resposta: string;
  conhecimentos: Pick<Conhecimento, 'id' | 'tipo' | 'titulo'>[];
  sozinha: { sairia: true; texto: string } | { sairia: false; motivo: string };
  noFormato: boolean;
  duracaoMs: number;
}

/** Como a equipe quer que a secretária atenda (Lote 6). */
export interface Ensinamento {
  id: string;
  texto: string;
  ativo: boolean;
  atualizadoEm: string;
}

export interface PainelDoAssistente {
  modo: ModoDoAssistente;
  perfil: PerfilDaSecretaria;
  tons: { chave: TomDaSecretaria; rotulo: string }[];
  confirmacao: { por: string | null; em: string } | null;
  servidor: { configurado: boolean; modelo: string | null };
  podeMudarModo: boolean;
  confirmacoes: { chave: string; texto: string }[];
}

export interface SugestaoDoAssistente {
  id: string;
  mensagemId: string;
  modo: Exclude<ModoDoAssistente, 'DESLIGADO'>;
  texto: string;
  assunto: AssuntoDoAssistente | null;
  enviadaSozinha: boolean;
  /** Por que não saiu sozinha (só no modo SOZINHA). */
  motivo: string | null;
  usada: boolean;
  respondida: boolean;
  criadoEm: string;
}

export interface ComparacaoDoAssistente {
  dias: number;
  resumo: {
    sugestoes: number;
    enviadasSozinha: number;
    respondidas: number;
    usadas: number;
  };
  itens: (SugestaoDoAssistente & {
    perguntaDoPaciente: string | null;
    respostaDoAtendente: string | null;
    duracaoMs: number;
    /** Lote 6: a resposta da equipe já virou conhecimento. */
    conhecimentoId: string | null;
    /** Lote 6: o item que a secretária citou (e que saiu, se sozinha). */
    conhecimentoUsado: string | null;
  })[];
}

/** Lote 10: importacao de quem vem de outra plataforma. */
export interface OcorrenciaDaImportacao {
  linha: number;
  motivo: string;
  planilha: 'clientes' | 'historico';
  tipo: 'erro' | 'aviso' | 'fora do prazo';
}

export interface ResumoDaImportacao {
  origem: string;
  clientes: {
    linhas: number;
    novos: number;
    completados: number;
    semMudanca: number;
    foraDoPrazo: number;
    comErro: number;
    comAviso: number;
    soNoHistorico: number;
  };
  historico: {
    linhas: number;
    importadas: number;
    jaImportadas: number;
    foraDoPrazo: number;
    comErro: number;
  };
  etiquetasNovas: string[];
  colunasIgnoradas: { clientes: string[]; historico: string[] };
  ocorrencias: OcorrenciaDaImportacao[];
  totalDeOcorrencias: number;
}

export interface ResultadoDaImportacao {
  importacaoId: string | null;
  simulada: boolean;
  resumo: ResumoDaImportacao;
}

export interface ImportacaoDaEmpresa {
  id: string;
  origem: string;
  autorEmail: string | null;
  criadoEm: string;
  concluidaEm: string | null;
  desfeitaEm: string | null;
  resumo: ResumoDaImportacao;
  desfazer: { pode: boolean; motivo: string | null } | null;
}

export interface ImportacaoDesfeita {
  clientesRemovidos: number;
  mensagensRemovidas: number;
  clientesRevertidos: number;
  clientesMantidos: number;
  etiquetasRemovidas: number;
}
