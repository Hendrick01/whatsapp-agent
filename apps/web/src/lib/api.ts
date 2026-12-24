import type {
  BuscaDeTitular,
  AcessoDeManutencao,
  AgendamentoDoPainel,
  AntesDaTroca,
  CadastroDeSegundoFator,
  CampanhaPublica,
  ConfiguracaoDaClinica,
  ImportacaoDaEmpresa,
  ImportacaoDesfeita,
  FeriadosDaClinica,
  RecursosDaClinica,
  RespostaRapida,
  Unidade,
  RoteiroDoBot,
  RoteiroPublico,
  PainelDoAssistente,
  SugestaoDoAssistente,
  ComparacaoDoAssistente,
  ModoDoAssistente,
  PerfilDaSecretaria,
  Conhecimento,
  DadosDoConhecimento,
  Ensinamento,
  RascunhoDeConhecimento,
  ResultadoDaImportacao,
  ResultadoDoTeste,
  VersaoDoRoteiro,
  HorarioAtendimento,
  ConcessaoDeManutencao,
  EmpresaCriada,
  EmpresaDaPlataforma,
  UsoDoMes,
  ItemDaConferencia,
  LigacaoDoWhatsapp,
  NovaEmpresa,
  DesafioDeSegundoFator,
  LogDeAuditoria,
  ResultadoDeLogin,
  ResumoDoDia,
  SituacaoDoSegundoFator,
  SituacaoLgpd,
  StatusAprovacaoMeta,
  TemplateDoPainel,
  CategoriaTemplate,
  CartaoDoFunil,
  ColunaDoFunil,
  DetalheDaConversa,
  DetalhesDaMudanca,
  ItemDaFila,
  MensagemDoPainel,
  ResumoDeConversa,
  DentistaPublico,
  RegraDeAutomacao,
  ResumoDeAvisos,
  Metricas,
  CustoMeta,
  Sessao,
  StatusAgendamento,
  StatusFunil,
  UsuarioDaEquipe,
  UsuarioPublico,
  PapelUsuario,
} from '../types';

/**
 * O access token vive so em memoria. O refresh token nao existe mais aqui:
 * desde a Fase 14 ele viaja em cookie httpOnly (ETP15), fora do alcance de
 * qualquer script da pagina — inclusive de um XSS.
 *
 * Consequencia pratica: o painel nao tem como saber se ha sessao gravada, entao
 * ele simplesmente tenta renovar ao abrir; 401 significa "nao havia sessao".
 */
let accessToken: string | null = null;
let renovacaoEmAndamento: Promise<boolean> | null = null;
let aoEncerrar: (() => void) | null = null;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    mensagem: string,
    /** Corpo da resposta, para quem precisa de mais que a mensagem (Lote 3). */
    readonly corpo?: unknown,
  ) {
    super(mensagem);
  }
}

export function definirSessao(sessao: Sessao | null): void {
  accessToken = sessao?.accessToken ?? null;
}

/** Registra o callback chamado quando a sessao nao pode mais ser renovada. */
export function aoEncerrarSessao(callback: () => void): void {
  aoEncerrar = callback;
}

export const obterAccessToken = (): string | null => accessToken;

async function requisitar<T>(
  caminho: string,
  init: RequestInit,
): Promise<{ resposta: Response; corpo: T | null }> {
  const resposta = await fetch(caminho, {
    ...init,
    // O cookie httpOnly do refresh so viaja com `credentials`.
    credentials: 'same-origin',
    headers: {
      // Com FormData (upload de mídia, Lote 2) o navegador põe o multipart
      // com a fronteira; um Content-Type fixo aqui quebraria o corpo.
      ...(init.body instanceof FormData
        ? {}
        : { 'Content-Type': 'application/json' }),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...init.headers,
    },
  });

  const corpo = resposta.status === 204 ? null : ((await resposta.json()) as T);

  return { resposta, corpo };
}

/** Renova a sessao a partir do refresh token salvo. Chamadas simultaneas compartilham a mesma tentativa. */
export function renovarSessao(): Promise<boolean> {
  renovacaoEmAndamento ??= (async () => {
    try {
      const resposta = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!resposta.ok) {
        definirSessao(null);
        aoEncerrar?.();
        return false;
      }

      definirSessao((await resposta.json()) as Sessao);
      return true;
    } finally {
      renovacaoEmAndamento = null;
    }
  })();

  return renovacaoEmAndamento;
}

/**
 * Fetch autenticado. Em caso de 401 tenta renovar a sessao uma vez e repete a
 * requisicao, para que o access token curto (15 min) nao derrube o atendente no
 * meio do expediente.
 */
export async function apiFetch<T>(
  caminho: string,
  init: RequestInit = {},
): Promise<T> {
  let { resposta, corpo } = await requisitar<T>(caminho, init);

  if (resposta.status === 401 && (await renovarSessao())) {
    ({ resposta, corpo } = await requisitar<T>(caminho, init));
  }

  if (!resposta.ok) {
    const mensagem =
      (corpo as { message?: string | string[] })?.message ??
      `Erro ${resposta.status}`;

    throw new ApiError(
      resposta.status,
      Array.isArray(mensagem) ? mensagem.join(', ') : mensagem,
      corpo,
    );
  }

  return corpo as T;
}

/**
 * Busca um arquivo em vez de JSON (Fase 15).
 *
 * A midia do paciente nao tem URL publica — cada arquivo e prontuario, e link
 * publico vaza pelo proprio WhatsApp. Ela sai da API autenticada, entao o painel
 * a busca com o token e monta um `blob:` local para exibir.
 */
export async function apiFetchArquivo(
  caminho: string,
  init: RequestInit = {},
): Promise<Blob> {
  // Lido a cada tentativa: depois de renovar a sessao, o token e outro.
  const buscar = () =>
    fetch(caminho, {
      ...init,
      credentials: 'same-origin',
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
    });

  let resposta = await buscar();

  if (resposta.status === 401 && (await renovarSessao())) {
    resposta = await buscar();
  }

  if (!resposta.ok) {
    // A recusa vem em JSON (ex.: 409 de cadastro anonimizado): mostra o motivo.
    const corpo = (await resposta.json().catch(() => null)) as {
      message?: string | string[];
    } | null;
    const mensagem = corpo?.message ?? `Erro ${resposta.status}`;

    throw new ApiError(
      resposta.status,
      Array.isArray(mensagem) ? mensagem.join(', ') : mensagem,
      corpo,
    );
  }

  return resposta.blob();
}

/**
 * Primeira etapa do login. Gestor com 2FA ativo (ETP15) nao recebe sessao aqui:
 * recebe o desafio, e quem conclui e `concluirSegundoFator`.
 */
export async function login(
  email: string,
  senha: string,
): Promise<ResultadoDeLogin> {
  const resposta = await apiFetch<Sessao | DesafioDeSegundoFator>(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify({ email, senha }) },
  );

  if ('desafio' in resposta) {
    return { tipo: 'desafio', desafio: resposta };
  }

  definirSessao(resposta);
  return { tipo: 'sessao', sessao: resposta };
}

export async function concluirSegundoFator(
  desafio: string,
  codigo: string,
): Promise<Sessao> {
  const sessao = await apiFetch<Sessao>('/api/auth/login/2fa', {
    method: 'POST',
    body: JSON.stringify({ desafio, codigo }),
  });

  definirSessao(sessao);
  return sessao;
}

export async function logout(): Promise<void> {
  definirSessao(null);

  // Melhor esforco: mesmo que a revogacao falhe, a sessao local ja acabou.
  // O cookie e apagado pelo proprio servidor na resposta.
  await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
  }).catch(() => undefined);
}

// ---------------------------------------------------------------------------
// Verificacao em duas etapas, auditoria e LGPD (ETP15)
// ---------------------------------------------------------------------------

export const situacaoDoSegundoFator = (): Promise<SituacaoDoSegundoFator> =>
  apiFetch<SituacaoDoSegundoFator>('/api/auth/2fa');

export const iniciarSegundoFator = (): Promise<CadastroDeSegundoFator> =>
  apiFetch<CadastroDeSegundoFator>('/api/auth/2fa/iniciar', { method: 'POST' });

export const ativarSegundoFator = (
  codigo: string,
): Promise<{ codigosDeRecuperacao: string[] }> =>
  apiFetch('/api/auth/2fa/ativar', {
    method: 'POST',
    body: JSON.stringify({ codigo }),
  });

export const desativarSegundoFator = (senha: string): Promise<void> =>
  apiFetch('/api/auth/2fa/desativar', {
    method: 'POST',
    body: JSON.stringify({ senha }),
  });

export const renovarCodigosDeRecuperacao = (): Promise<{
  codigosDeRecuperacao: string[];
}> => apiFetch('/api/auth/2fa/codigos', { method: 'POST' });

export const listarAuditoria = (parametros: {
  recurso?: string;
  apenasManutencao?: boolean;
  limite?: number;
} = {}): Promise<LogDeAuditoria[]> => {
  const query = new URLSearchParams();

  if (parametros.recurso) query.set('recurso', parametros.recurso);
  if (parametros.apenasManutencao) query.set('apenasManutencao', 'true');
  if (parametros.limite) query.set('limite', String(parametros.limite));

  const sufixo = query.toString();

  return apiFetch<LogDeAuditoria[]>(
    `/api/auditoria${sufixo ? `?${sufixo}` : ''}`,
  );
};

export const situacaoLgpd = (): Promise<SituacaoLgpd> =>
  apiFetch<SituacaoLgpd>('/api/lgpd');

export const executarRetencao = (): Promise<{
  anonimizados: Record<string, number>;
  acessosEncerrados: number;
}> => apiFetch('/api/lgpd/executar', { method: 'POST' });

/** Acha o titular de um pedido pelo telefone com DDD ou pelo nome (Lote 11). */
export const buscarTitular = (busca: string): Promise<BuscaDeTitular> =>
  apiFetch(`/api/lgpd/clientes?busca=${encodeURIComponent(busca)}`);

/** Copia dos dados em .zip; o motivo vai para a auditoria (Lote 11). */
export const baixarDadosDoTitular = (clienteId: string, motivo: string): Promise<Blob> =>
  apiFetchArquivo(`/api/lgpd/clientes/${clienteId}/exportacao`, {
    method: 'POST',
    body: JSON.stringify({ motivo }),
  });

export const esquecerCliente = (
  clienteId: string,
  motivo: string,
): Promise<{ clienteId: string; anonimizadoEm: string }> =>
  apiFetch(`/api/lgpd/clientes/${clienteId}`, {
    method: 'DELETE',
    body: JSON.stringify({ motivo }),
  });

export const listarAcessosDeManutencao = (): Promise<AcessoDeManutencao[]> =>
  apiFetch<AcessoDeManutencao[]>('/api/lgpd/manutencao');

export const concederManutencao = (
  motivo: string,
  horas: number,
): Promise<ConcessaoDeManutencao> =>
  apiFetch('/api/lgpd/manutencao', {
    method: 'POST',
    body: JSON.stringify({ motivo, horas }),
  });

export const encerrarManutencao = (id: string): Promise<void> =>
  apiFetch(`/api/lgpd/manutencao/${id}`, { method: 'DELETE' });

// ---------------------------------------------------------------------------
// Plataforma (Lote 8): so o operador

/** Importacoes de outra plataforma da empresa (Lote 10). */
export const listarImportacoes = (
  empresaId: string,
): Promise<ImportacaoDaEmpresa[]> =>
  apiFetch<ImportacaoDaEmpresa[]>(
    `/api/plataforma/empresas/${empresaId}/importacoes`,
  );

/** Envia as planilhas; sem `gravar`, so simula. */
export const importarPlanilhas = (
  empresaId: string,
  envio: { origem: string; gravar: boolean; clientes?: File; historico?: File },
): Promise<ResultadoDaImportacao> => {
  const formulario = new FormData();
  formulario.append('origem', envio.origem);
  formulario.append('simular', envio.gravar ? 'false' : 'true');
  if (envio.clientes) {
    formulario.append('clientes', envio.clientes, envio.clientes.name);
  }
  if (envio.historico) {
    formulario.append('historico', envio.historico, envio.historico.name);
  }

  return apiFetch<ResultadoDaImportacao>(
    `/api/plataforma/empresas/${empresaId}/importacoes`,
    { method: 'POST', body: formulario },
  );
};

export const desfazerImportacao = (
  empresaId: string,
  importacaoId: string,
): Promise<ImportacaoDesfeita> =>
  apiFetch<ImportacaoDesfeita>(
    `/api/plataforma/empresas/${empresaId}/importacoes/${importacaoId}/desfazer`,
    { method: 'POST' },
  );

export const listarEmpresas = (): Promise<EmpresaDaPlataforma[]> =>
  apiFetch<EmpresaDaPlataforma[]>('/api/plataforma/empresas');

export const criarEmpresa = (dados: NovaEmpresa): Promise<EmpresaCriada> =>
  apiFetch('/api/plataforma/empresas', {
    method: 'POST',
    body: JSON.stringify(dados),
  });

export const alterarSituacaoDaEmpresa = (
  id: string,
  ativa: boolean,
): Promise<EmpresaDaPlataforma> =>
  apiFetch(`/api/plataforma/empresas/${id}/situacao`, {
    method: 'PATCH',
    body: JSON.stringify({ ativa }),
  });

/** Lado a lado com a plataforma anterior no mesmo numero (Lote 10). */
export const definirLadoALado = (
  id: string,
  ligado: boolean,
): Promise<EmpresaDaPlataforma> =>
  apiFetch<EmpresaDaPlataforma>(`/api/plataforma/empresas/${id}/lado-a-lado`, {
    method: 'PUT',
    body: JSON.stringify({ ligado }),
  });

/** O que todo mundo do painel precisa saber da empresa (Lote 10). */
export const obterSituacaoDaEmpresa = (): Promise<{
  ladoALadoDesde: string | null;
}> => apiFetch('/api/clinica/situacao');

export const ligarWhatsappDaEmpresa = (
  id: string,
  dados: LigacaoDoWhatsapp,
): Promise<EmpresaDaPlataforma> =>
  apiFetch(`/api/plataforma/empresas/${id}/whatsapp`, {
    method: 'PUT',
    body: JSON.stringify(dados),
  });

/** Uso e custo de todas as empresas no mês (Lote 9); sem mês, o corrente. */
export const obterUsoDoMes = (mes?: string): Promise<UsoDoMes> =>
  apiFetch(`/api/plataforma/uso${mes ? `?mes=${mes}` : ''}`);

/** Planilha do mês (CSV para o Excel em português), para cobrar (Lote 9). */
export const baixarPlanilhaDoUso = (mes: string): Promise<Blob> =>
  apiFetchArquivo(`/api/plataforma/uso/planilha?mes=${mes}`);

/** `null` volta ao teto padrão da plataforma; 0 tira o aviso da empresa. */
export const definirTetoDaEmpresa = (
  id: string,
  teto: number | null,
): Promise<EmpresaDaPlataforma> =>
  apiFetch(`/api/plataforma/empresas/${id}/teto`, {
    method: 'PUT',
    body: JSON.stringify({ teto }),
  });

export const conferirWhatsappDaEmpresa = (
  id: string,
): Promise<ItemDaConferencia[]> =>
  apiFetch(`/api/plataforma/empresas/${id}/whatsapp/conferir`, {
    method: 'POST',
  });

// ---------------------------------------------------------------------------
// Painel de conversas (ETP6) e fila (ETP8/ETP9)
// ---------------------------------------------------------------------------

export const listarConversas = (parametros: {
  apenasMinhas?: boolean;
  incluirEncerradas?: boolean;
  busca?: string;
}): Promise<ResumoDeConversa[]> => {
  const query = new URLSearchParams();

  if (parametros.apenasMinhas) query.set('apenasMinhas', 'true');
  if (parametros.incluirEncerradas) query.set('incluirEncerradas', 'true');
  if (parametros.busca) query.set('busca', parametros.busca);

  const sufixo = query.toString();

  return apiFetch<ResumoDeConversa[]>(
    `/api/conversas${sufixo ? `?${sufixo}` : ''}`,
  );
};

export const detalharConversa = (id: string): Promise<DetalheDaConversa> =>
  apiFetch<DetalheDaConversa>(`/api/conversas/${id}`);

/** Historico da plataforma anterior, trazido pela importacao (Lote 10). */
export const obterAntesDaTroca = (id: string): Promise<AntesDaTroca> =>
  apiFetch<AntesDaTroca>(`/api/conversas/${id}/antes-da-troca`);

export const listarMensagens = (
  id: string,
  antesDe?: string,
): Promise<MensagemDoPainel[]> =>
  apiFetch<MensagemDoPainel[]>(
    `/api/conversas/${id}/mensagens${antesDe ? `?antesDe=${encodeURIComponent(antesDe)}` : ''}`,
  );

/** `sugestaoId`: o atendente tocou "Usar esta resposta" do assistente (Lote 3). */
export const responderConversa = (
  id: string,
  texto: string,
  sugestaoId?: string,
): Promise<{ mensagemId: string; waMessageId: string }> =>
  apiFetch(`/api/conversas/${id}/mensagens`, {
    method: 'POST',
    body: JSON.stringify(sugestaoId ? { texto, sugestaoId } : { texto }),
  });

/**
 * Foto, áudio, vídeo ou documento do atendente (Lote 2). O arquivo sobe para a
 * nossa API, que o manda à Meta: nenhum link público no caminho.
 */
export const enviarMidiaNaConversa = (
  id: string,
  arquivo: File,
  legenda?: string,
): Promise<{ mensagemId: string; waMessageId: string }> => {
  const formulario = new FormData();
  formulario.append('arquivo', arquivo, arquivo.name);
  if (legenda) formulario.append('legenda', legenda);

  return apiFetch(`/api/conversas/${id}/midia`, {
    method: 'POST',
    body: formulario,
  });
};

export const marcarConversaComoLida = (id: string): Promise<{ naoLidas: number }> =>
  apiFetch(`/api/conversas/${id}/lida`, { method: 'POST' });

export const salvarDadosDoCliente = (
  id: string,
  dados: {
    nome?: string;
    cidade?: string;
    observacoes?: string;
    consentimento?: boolean;
  },
): Promise<DetalheDaConversa> =>
  apiFetch(`/api/conversas/${id}/cliente`, {
    method: 'PATCH',
    body: JSON.stringify(dados),
  });

/**
 * Envio manual de template (ETP2). Único caminho para falar com quem está fora
 * da janela de 24 h — antes da Fase 14.5 o painel avisava disso sem oferecer
 * saída nenhuma.
 */
export const enviarTemplateNaConversa = (
  id: string,
  templateId: string,
  parametros: string[],
): Promise<{ mensagemId: string; waMessageId: string; texto: string }> =>
  apiFetch(`/api/conversas/${id}/template`, {
    method: 'POST',
    body: JSON.stringify({ templateId, parametros }),
  });

// ---------------------------------------------------------------------------
// Configuração da clínica e senha (Fase 14.5)
// ---------------------------------------------------------------------------

export const obterConfiguracaoDaClinica = (): Promise<ConfiguracaoDaClinica> =>
  apiFetch<ConfiguracaoDaClinica>('/api/clinica');

export const salvarConfiguracaoDaClinica = (dados: {
  nome?: string;
  fusoHorario?: string;
  horarioAtendimento?: HorarioAtendimento;
  feriados?: FeriadosDaClinica;
  recursos?: Partial<RecursosDaClinica>;
  razaoSocial?: string;
  documento?: string;
  encarregadoNome?: string;
  privacidadeContato?: string;
}): Promise<ConfiguracaoDaClinica> =>
  apiFetch('/api/clinica', { method: 'PATCH', body: JSON.stringify(dados) });

/**
 * Troca da própria senha. Exige a atual — é o que a diferencia do reset.
 *
 * O servidor encerra todas as sessões, inclusive a que fez a troca, e devolve
 * uma nova: sem guardá-la aqui, o painel seguiria com o acesso antigo, ainda
 * restrito pela senha temporária (Lote 17).
 */
export async function alterarSenha(
  senhaAtual: string,
  novaSenha: string,
): Promise<Sessao> {
  const sessao = await apiFetch<Sessao>('/api/auth/senha', {
    method: 'POST',
    body: JSON.stringify({ senhaAtual, novaSenha }),
  });

  definirSessao(sessao);
  return sessao;
}

/** Reset pelo admin: o servidor gera a senha e a mostra uma única vez. */
export const resetarSenhaDeUsuario = (
  id: string,
): Promise<{ senhaTemporaria: string }> =>
  apiFetch(`/api/usuarios/${id}/senha`, { method: 'POST' });

export const baixarArquivoDaMensagem = (mensagemId: string): Promise<Blob> =>
  apiFetchArquivo(`/api/mensagens/${mensagemId}/arquivo`);

export const listarEquipe = (): Promise<UsuarioDaEquipe[]> =>
  apiFetch<UsuarioDaEquipe[]>('/api/usuarios');

/**
 * Cadastra alguém na equipe (Lote 15). A senha é gerada no servidor e volta uma
 * única vez; a pessoa troca no primeiro acesso.
 */
export const cadastrarNaEquipe = (dados: {
  nome: string;
  email: string;
  papel: PapelUsuario;
  unidadeIds: string[];
}): Promise<{ usuario: UsuarioPublico; senhaTemporaria: string }> =>
  apiFetch('/api/usuarios', { method: 'POST', body: JSON.stringify(dados) });

/**
 * Corrige, desativa ou reativa alguém da equipe (Lote 16). Só vai o que mudou;
 * `unidadeIds` vazia = todas (Lote 5). Quem deixa de atender devolve as
 * conversas para a fila, e a resposta diz quantas foram.
 */
export const atualizarNaEquipe = (
  id: string,
  dados: {
    nome?: string;
    email?: string;
    papel?: PapelUsuario;
    ativo?: boolean;
    unidadeIds?: string[];
  },
): Promise<UsuarioPublico & { conversasDevolvidas: number }> =>
  apiFetch(`/api/usuarios/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(dados),
  });

/** Desfaz na hora o bloqueio por tentativas de login (Fase 14.5). */
export const liberarBloqueioDeUsuario = (id: string): Promise<void> =>
  apiFetch(`/api/usuarios/${id}/bloqueio`, { method: 'DELETE' });

// ---------------------------------------------------------------------------
// Templates da Meta (ETP2/ETP14)
// ---------------------------------------------------------------------------

export const listarTemplates = (): Promise<TemplateDoPainel[]> =>
  apiFetch<TemplateDoPainel[]>('/api/templates');

export const criarTemplate = (dados: {
  nome: string;
  texto: string;
  categoria: CategoriaTemplate;
  metaTemplateName?: string;
}): Promise<TemplateDoPainel> =>
  apiFetch('/api/templates', { method: 'POST', body: JSON.stringify(dados) });

export const atualizarTemplate = (
  id: string,
  dados: {
    texto?: string;
    metaTemplateName?: string;
    status?: StatusAprovacaoMeta;
    categoria?: CategoriaTemplate;
  },
): Promise<TemplateDoPainel> =>
  apiFetch(`/api/templates/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(dados),
  });

export const removerTemplate = (id: string): Promise<void> =>
  apiFetch(`/api/templates/${id}`, { method: 'DELETE' });

// ---------------------------------------------------------------------------
// Respostas rápidas (Lote 2)
// ---------------------------------------------------------------------------

export const listarUnidades = (): Promise<Unidade[]> =>
  apiFetch<Unidade[]>('/api/unidades');

export interface DadosDaUnidade {
  nome?: string;
  codigo?: string;
  endereco?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  ativa?: boolean;
}

export const criarUnidade = (dados: DadosDaUnidade): Promise<Unidade> =>
  apiFetch('/api/unidades', { method: 'POST', body: JSON.stringify(dados) });

export const atualizarUnidade = (
  id: string,
  dados: DadosDaUnidade,
): Promise<Unidade> =>
  apiFetch(`/api/unidades/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(dados),
  });

export const listarRespostasRapidas = (): Promise<RespostaRapida[]> =>
  apiFetch<RespostaRapida[]>('/api/respostas-rapidas');

export const criarRespostaRapida = (dados: {
  atalho: string;
  texto: string;
}): Promise<RespostaRapida> =>
  apiFetch('/api/respostas-rapidas', {
    method: 'POST',
    body: JSON.stringify(dados),
  });

export const atualizarRespostaRapida = (
  id: string,
  dados: { atalho?: string; texto?: string },
): Promise<RespostaRapida> =>
  apiFetch(`/api/respostas-rapidas/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(dados),
  });

export const removerRespostaRapida = (id: string): Promise<void> =>
  apiFetch(`/api/respostas-rapidas/${id}`, { method: 'DELETE' });

// ---------------------------------------------------------------------------
// Roteiro do bot (Lote 3)
// ---------------------------------------------------------------------------

export const obterRoteiro = (): Promise<RoteiroPublico> =>
  apiFetch<RoteiroPublico>('/api/roteiro');

/** `base` é a versão aberta para editar; `null` quando era o padrão. */
export const salvarRoteiro = (
  roteiro: RoteiroDoBot,
  base: number | null,
): Promise<RoteiroPublico> =>
  apiFetch('/api/roteiro', {
    method: 'PUT',
    body: JSON.stringify({ roteiro, base }),
  });

export const historicoDoRoteiro = (): Promise<VersaoDoRoteiro[]> =>
  apiFetch<VersaoDoRoteiro[]>('/api/roteiro/historico');

export const versaoDoRoteiro = (
  numero: number,
): Promise<{ numero: number; roteiro: RoteiroDoBot }> =>
  apiFetch(`/api/roteiro/historico/${numero}`);

export const restaurarRoteiro = (
  numero: number,
  base: number | null,
): Promise<RoteiroPublico> =>
  apiFetch(`/api/roteiro/historico/${numero}/restaurar`, {
    method: 'POST',
    body: JSON.stringify({ base }),
  });

// ---------------------------------------------------------------------------
// Assistente de IA (Lote 3)
// ---------------------------------------------------------------------------

export const obterAssistente = (): Promise<PainelDoAssistente> =>
  apiFetch<PainelDoAssistente>('/api/assistente');

export const alterarAssistente = (dados: {
  modo?: ModoDoAssistente;
  perfil?: Partial<PerfilDaSecretaria>;
  confirmacoes?: string[];
}): Promise<PainelDoAssistente> =>
  apiFetch('/api/assistente', { method: 'PUT', body: JSON.stringify(dados) });

// Base de conhecimento da secretária (Lote 6)
export const listarConhecimentos = (): Promise<Conhecimento[]> =>
  apiFetch<Conhecimento[]>('/api/assistente/conhecimentos');

export const criarConhecimento = (
  dados: DadosDoConhecimento,
): Promise<Conhecimento> =>
  apiFetch('/api/assistente/conhecimentos', {
    method: 'POST',
    body: JSON.stringify(dados),
  });

export const atualizarConhecimento = (
  id: string,
  dados: DadosDoConhecimento,
): Promise<Conhecimento> =>
  apiFetch(`/api/assistente/conhecimentos/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(dados),
  });

export const rascunhoDeConhecimento = (
  sugestaoId: string,
): Promise<RascunhoDeConhecimento> =>
  apiFetch(`/api/assistente/conhecimentos/rascunho/${sugestaoId}`);

export const apagarConhecimento = (id: string): Promise<void> =>
  apiFetch(`/api/assistente/conhecimentos/${id}`, { method: 'DELETE' });

export const testarSecretaria = (pergunta: string): Promise<ResultadoDoTeste> =>
  apiFetch('/api/assistente/teste', {
    method: 'POST',
    body: JSON.stringify({ pergunta }),
  });

export const listarEnsinamentos = (): Promise<Ensinamento[]> =>
  apiFetch<Ensinamento[]>('/api/assistente/ensinamentos');

export const criarEnsinamento = (dados: {
  texto: string;
}): Promise<Ensinamento> =>
  apiFetch('/api/assistente/ensinamentos', {
    method: 'POST',
    body: JSON.stringify(dados),
  });

export const atualizarEnsinamento = (
  id: string,
  dados: { texto?: string; ativo?: boolean },
): Promise<Ensinamento> =>
  apiFetch(`/api/assistente/ensinamentos/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(dados),
  });

export const apagarEnsinamento = (id: string): Promise<void> =>
  apiFetch(`/api/assistente/ensinamentos/${id}`, { method: 'DELETE' });

export const comparacaoDoAssistente = (): Promise<ComparacaoDoAssistente> =>
  apiFetch<ComparacaoDoAssistente>('/api/assistente/comparacao');

export const sugestoesDaConversa = (
  conversaId: string,
): Promise<SugestaoDoAssistente[]> =>
  apiFetch(`/api/assistente/conversas/${conversaId}/sugestoes`);

// ---------------------------------------------------------------------------
// Divulgação: QR do número e do canal (Lote 3)
// ---------------------------------------------------------------------------

export const obterDivulgacao = (): Promise<{
  numero: string | null;
  aviso: string | null;
}> => apiFetch('/api/divulgacao');

export const gerarQr = (url: string): Promise<{ url: string; svg: string }> =>
  apiFetch('/api/divulgacao/qr', {
    method: 'POST',
    body: JSON.stringify({ url }),
  });

export const listarFila = (): Promise<ItemDaFila[]> =>
  apiFetch<ItemDaFila[]>('/api/fila');

export const assumirConversa = (id: string): Promise<unknown> =>
  apiFetch(`/api/fila/${id}/assumir`, { method: 'POST' });

export const liberarConversa = (id: string, motivo?: string): Promise<unknown> =>
  apiFetch(`/api/fila/${id}/liberar`, {
    method: 'POST',
    body: JSON.stringify(motivo ? { motivo } : {}),
  });

export const definirPresenca = (
  online: boolean,
): Promise<{ online: boolean; sugestoesRedistribuidas: number }> =>
  apiFetch('/api/fila/presenca', {
    method: 'PUT',
    body: JSON.stringify({ online }),
  });

// ---------------------------------------------------------------------------
// Kanban do funil (ETP7)
// ---------------------------------------------------------------------------

export const listarQuadro = (busca?: string): Promise<ColunaDoFunil[]> =>
  apiFetch<ColunaDoFunil[]>(
    `/api/kanban${busca ? `?busca=${encodeURIComponent(busca)}` : ''}`,
  );

export const moverCartao = (
  clienteId: string,
  statusFunil: StatusFunil,
  detalhes: DetalhesDaMudanca = {},
): Promise<CartaoDoFunil> =>
  apiFetch(`/api/kanban/${clienteId}`, {
    method: 'PATCH',
    body: JSON.stringify({ statusFunil, ...detalhes }),
  });

// ---------------------------------------------------------------------------
// Agenda (ETP1)
// ---------------------------------------------------------------------------

export const listarAgenda = (filtros: {
  de?: string;
  ate?: string;
  dentistaId?: string;
  clienteId?: string;
}): Promise<AgendamentoDoPainel[]> => {
  const query = new URLSearchParams();

  for (const [chave, valor] of Object.entries(filtros)) {
    if (valor) query.set(chave, valor);
  }

  const sufixo = query.toString();

  return apiFetch<AgendamentoDoPainel[]>(
    `/api/agendamentos${sufixo ? `?${sufixo}` : ''}`,
  );
};

export const criarAgendamento = (dados: {
  clienteId: string;
  inicioEm: string;
  dentistaId?: string;
  conversaId?: string;
  duracaoMinutos?: number;
  procedimento?: string;
  valor?: number;
}): Promise<AgendamentoDoPainel> =>
  apiFetch('/api/agendamentos', {
    method: 'POST',
    body: JSON.stringify(dados),
  });

export const reagendar = (
  id: string,
  dados: {
    inicioEm?: string;
    dentistaId?: string;
    observacao?: string;
    valor?: number | null;
  },
): Promise<AgendamentoDoPainel> =>
  apiFetch(`/api/agendamentos/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(dados),
  });

export const registrarStatusDaConsulta = (
  id: string,
  status: StatusAgendamento,
): Promise<AgendamentoDoPainel> =>
  apiFetch(`/api/agendamentos/${id}/status`, {
    method: 'POST',
    body: JSON.stringify({ status }),
  });

export const listarDentistas = (): Promise<DentistaPublico[]> =>
  apiFetch<DentistaPublico[]>('/api/dentistas');

export const criarDentista = (dados: {
  nome: string;
  especialidade?: string;
}): Promise<DentistaPublico> =>
  apiFetch('/api/dentistas', { method: 'POST', body: JSON.stringify(dados) });

// ---------------------------------------------------------------------------
// Automações (ETP14)
// ---------------------------------------------------------------------------

export const listarAutomacoes = (): Promise<{
  ativas: boolean;
  /** Chave da clínica (Lote 2); só vale com `ativas` também ligado. */
  ativasNaClinica: boolean;
  regras: RegraDeAutomacao[];
}> => apiFetch('/api/automacoes');

// ---------------------------------------------------------------------------
// Notificações (ETP13)
// ---------------------------------------------------------------------------

export const obterResumoDeAvisos = (): Promise<ResumoDeAvisos> =>
  apiFetch<ResumoDeAvisos>('/api/notificacoes/resumo');

// ---------------------------------------------------------------------------
// Dashboard (ETP12)
// ---------------------------------------------------------------------------

export const obterMetricas = (periodo: {
  de?: string;
  ate?: string;
}): Promise<Metricas> => {
  const query = new URLSearchParams();

  if (periodo.de) query.set('de', periodo.de);
  if (periodo.ate) query.set('ate', periodo.ate);

  const sufixo = query.toString();

  return apiFetch<Metricas>(`/api/metricas${sufixo ? `?${sufixo}` : ''}`);
};

/** Custo estimado das mensagens na Meta no período (Lote 1). */
/** Sem `dia`, o servidor resume o "ontem" do calendário da clínica. */
export const obterResumoDoDia = (dia?: 'hoje' | string): Promise<ResumoDoDia> =>
  apiFetch(
    `/api/metricas/resumo-do-dia${dia ? `?dia=${encodeURIComponent(dia)}` : ''}`,
  );

export const obterCustoMeta = (periodo: {
  de?: string;
  ate?: string;
}): Promise<CustoMeta> => {
  const query = new URLSearchParams();

  if (periodo.de) query.set('de', periodo.de);
  if (periodo.ate) query.set('ate', periodo.ate);

  const sufixo = query.toString();

  return apiFetch<CustoMeta>(
    `/api/metricas/custo-meta${sufixo ? `?${sufixo}` : ''}`,
  );
};

export const definirInvestimento = (
  id: string,
  investimento: number | null,
): Promise<CampanhaPublica> =>
  apiFetch(`/api/campanhas/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ investimento }),
  });
