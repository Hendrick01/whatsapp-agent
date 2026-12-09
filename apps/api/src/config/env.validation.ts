import { z } from 'zod';

/**
 * Chave AES usada quando ninguem configurou `CRIPTO_CHAVE`. Existe para o
 * ambiente local subir sem cerimonia e e recusada explicitamente em producao —
 * uma chave publica no repositorio nao protege nada.
 */
export const CRIPTO_CHAVE_DE_DESENVOLVIMENTO =
  'ZGVzZW52b2x2aW1lbnRvLWNoYXZlLWxvY2FsLTMyYnk=';

/**
 * Contrato das variaveis de ambiente e unica fonte de defaults da aplicacao.
 * Se algo obrigatorio faltar, a API falha no boot com uma mensagem clara em
 * vez de quebrar em runtime na primeira requisicao.
 */
export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3000),

  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL e obrigatoria')
    .refine((value) => value.startsWith('postgres'), {
      message: 'DATABASE_URL deve apontar para um banco postgres',
    }),

  REDIS_HOST: z.string().min(1).default('localhost'),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_PASSWORD: z.string().optional(),

  CORS_ORIGINS: z.string().default('http://localhost:5173'),

  JWT_SECRET: z
    .string()
    .min(32, 'JWT_SECRET precisa de pelo menos 32 caracteres'),
  JWT_ACCESS_EXPIRES_IN_MINUTES: z.coerce.number().int().positive().default(15),
  JWT_REFRESH_EXPIRES_IN_DAYS: z.coerce.number().int().positive().default(7),

  // Meta WhatsApp Cloud API (ETP2/ETP5). Vazias sao aceitas em
  // desenvolvimento, mas nao ha caminho que aceite webhook sem assinatura: sem
  // META_APP_SECRET o endpoint responde 503. Em producao sao obrigatorias.
  META_APP_SECRET: z.string().default(''),
  META_VERIFY_TOKEN: z.string().default(''),
  META_ACCESS_TOKEN: z.string().default(''),
  META_PHONE_NUMBER_ID: z.string().default(''),
  META_WABA_ID: z.string().default(''),
  // Teto de espera por resposta da Graph (Lote 2); arquivo espera 4x.
  META_TEMPO_LIMITE_MS: z.coerce.number().int().positive().default(15000),

  // --- Custo da Meta (Lote 1) ---------------------------------------------
  // Preco por mensagem cobrada, em reais, por categoria. A Meta diz em cada
  // callback de status se cobra a mensagem e em qual categoria, mas nunca o
  // valor: o valor vem daqui. Defaults: tabela do Brasil citada no guia de
  // plataforma de atendimento (dez/2026). A Meta muda a tabela de tempos em
  // tempos e cobra na moeda da WABA (`npm run meta:conferir` mostra qual):
  // confira na tabela oficial antes de usar o numero para cobrar alguem.
  META_PRECO_MARKETING: z.coerce.number().nonnegative().default(0.32),
  META_PRECO_UTILITY: z.coerce.number().nonnegative().default(0.035),
  META_PRECO_AUTHENTICATION: z.coerce.number().nonnegative().default(0.035),
  META_PRECO_SERVICE: z.coerce.number().nonnegative().default(0.035),
  // Teto do gasto do mes por clinica, em reais. Passou, o dashboard avisa.
  // 0 desliga o aviso.
  META_ALERTA_CUSTO_MES: z.coerce.number().nonnegative().default(0),

  // Interruptor de operacao das automacoes da ETP14. Existe para a clinica
  // pausar os disparos (e o custo por mensagem da Meta) sem precisar de deploy —
  // e nao para configurar regras, que seguem fixas no codigo.
  AUTOMACOES_ATIVAS: z.enum(['true', 'false']).default('true'),

  // --- ETP15 / LGPD -------------------------------------------------------
  // Chave AES-256 dos campos sensiveis em repouso. 32 bytes em base64 ou hex
  // (`openssl rand -base64 32`). Tem default so para o desenvolvimento local
  // subir sem cerimonia; em producao e obrigatoria, e trocar a chave depois de
  // haver dado gravado torna esse dado ilegivel.
  CRIPTO_CHAVE: z.string().default(CRIPTO_CHAVE_DE_DESENVOLVIMENTO),

  // 2FA (ETP15). Exigido de ADMIN e SUPERVISOR: enquanto nao ativarem, o token
  // deles so abre as rotas de configuracao do proprio 2FA. Desligado por
  // padrao em desenvolvimento (o seed nao teria como cadastrar um app
  // autenticador) e ligado por padrao em producao.
  EXIGIR_2FA_GESTAO: z.enum(['true', 'false']).optional(),

  // Politica de retencao (ETP15), em meses. Lead que nunca compareceu e nao
  // fala ha `RETENCAO_LEAD_MESES` e anonimizado; quem ja foi atendido tem
  // prazo maior por ser historico de atendimento.
  RETENCAO_LEAD_MESES: z.coerce.number().int().positive().default(24),
  RETENCAO_PACIENTE_MESES: z.coerce.number().int().positive().default(60),
  // Quem recusou o consentimento na triagem sai antes: nao ha base legal para
  // manter o cadastro, so o prazo minimo para nao reabrir a conversa no dia
  // seguinte pedindo tudo de novo.
  RETENCAO_RECUSA_DIAS: z.coerce.number().int().positive().default(30),

  // Teto do acesso de manutencao/suporte (ETP15): nenhuma concessao pode durar
  // mais que isso, mesmo que quem criou peca mais.
  MANUTENCAO_MAX_HORAS: z.coerce.number().int().positive().default(8),

  // --- Limite de tentativas de login (Fase 14.5) --------------------------
  // Falhas seguidas na mesma conta antes do bloqueio temporario. Cinco cobre o
  // erro honesto (senha antiga, caps lock) sem dar orcamento a um script.
  LOGIN_MAX_TENTATIVAS: z.coerce.number().int().positive().default(5),
  // Falhas seguidas do mesmo IP somando todas as contas. Maior que o limite por
  // conta porque a clinica inteira sai pelo mesmo IP: e o teto que barra uma
  // senha comum espalhada por muitos e-mails, nao o erro de digitacao.
  LOGIN_MAX_TENTATIVAS_IP: z.coerce.number().int().positive().default(20),
  LOGIN_JANELA_MINUTOS: z.coerce.number().int().positive().default(15),
  LOGIN_BLOQUEIO_MINUTOS: z.coerce.number().int().positive().default(15),
  // Teto da escalada: cada bloqueio novo em 24h dobra o anterior ate aqui.
  LOGIN_BLOQUEIO_MAX_MINUTOS: z.coerce.number().int().positive().default(60),

  // --- Midia recebida (Fase 15) ------------------------------------------
  // Pasta onde a midia do paciente e gravada. Em producao e um volume Docker
  // que entra no backup diario; o arquivo NAO e servido pelo Nginx, sai pela
  // API autenticada (cada um deles e prontuario).
  MIDIA_DIR: z.string().default('/var/lib/whatsapp-agent/midia'),
  // Teto por arquivo. O maior que o WhatsApp entrega e um documento de 100 MB,
  // mas guardar isso por conversa enche o disco de um VPS pequeno depressa;
  // 25 MB cobre foto, audio e a maioria dos exames em PDF.
  MIDIA_TAMANHO_MAXIMO_MB: z.coerce.number().int().positive().default(25),

  // --- Assistente de IA (Lote 3) -------------------------------------------
  // Endereco completo do POST de chat no formato do OpenAI, de servidor
  // proprio (vLLM, Ollama, llama.cpp) ou de servico externo. Vazio deixa o
  // assistente parado em todas as clinicas.
  IA_URL: z.union([z.literal(''), z.string().url()]).default(''),
  IA_MODELO: z.string().default(''),
  // Enviada como "Authorization: Bearer". Vazia para servidor sem chave.
  IA_CHAVE: z.string().default(''),
  IA_TEMPO_LIMITE_MS: z.coerce.number().int().positive().default(20000),

  // --- Transcricao de audio (Lote 3) ---------------------------------------
  // Endereco completo do POST de transcricao no formato do OpenAI
  // (".../v1/audio/transcriptions"). Vazio deixa a transcricao parada.
  TRANSCRICAO_URL: z.union([z.literal(''), z.string().url()]).default(''),
  // O OpenAI exige (whisper-1); servidor proprio costuma ter um padrao.
  TRANSCRICAO_MODELO: z.string().default(''),
  TRANSCRICAO_CHAVE: z.string().default(''),
  TRANSCRICAO_TEMPO_LIMITE_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(60000),

  // Paginas publicas de privacidade e de exclusao de dados (Lote 4): quem
  // opera o sistema, o documento (CNPJ), o e-mail para pedidos do titular e
  // o encarregado (DPO). Vazios deixam a pagina com aviso de incompleta.
  OPERADOR_NOME: z.string().default(''),
  OPERADOR_DOCUMENTO: z.string().default(''),
  PRIVACIDADE_CONTATO: z.union([z.literal(''), z.string().email()]).default(''),
  ENCARREGADO_NOME: z.string().default(''),

  // Proxies confiaveis (`1`, `loopback`, uma lista de IPs...). Vazio significa
  // "ninguem": o Express ignora o X-Forwarded-For e usa o IP da conexao. Sem
  // proxy na frente e o unico valor seguro — confiar no cabecalho deixaria
  // qualquer cliente forjar o proprio IP e escapar do limite por IP. A Fase 15
  // preenche isso quando existir Nginx/Cloudflare.
  TRUST_PROXY: z.string().default(''),
});

/** Variaveis sem as quais o endurecimento da ETP15 seria so aparencia. */
const LGPD_OBRIGATORIAS_EM_PRODUCAO = ['CRIPTO_CHAVE'] as const;

/** Variaveis da Meta sem as quais a integracao nao funciona em producao. */
const META_OBRIGATORIAS_EM_PRODUCAO = [
  'META_APP_SECRET',
  'META_VERIFY_TOKEN',
  'META_ACCESS_TOKEN',
  'META_PHONE_NUMBER_ID',
] as const;

export type Env = z.infer<typeof envSchema>;

/**
 * Usado pelo `ConfigModule.validate`. Devolve o ambiente validado sem descartar
 * as chaves fora do schema (META_*), que seguem acessiveis pelo ConfigService
 * ate ganharem suas proprias fases.
 */
export function validateEnv(
  raw: Record<string, unknown>,
): Record<string, unknown> {
  const parsed = envSchema.safeParse(raw);

  if (!parsed.success) {
    const detalhes = parsed.error.issues
      .map(
        (issue) => `  - ${issue.path.join('.') || '(raiz)'}: ${issue.message}`,
      )
      .join('\n');
    throw new Error(`Variaveis de ambiente invalidas:\n${detalhes}`);
  }

  // Em producao a integracao com a Meta nao pode subir pela metade: um webhook
  // sem segredo configurado seria porta aberta, e um token ausente so apareceria
  // na primeira tentativa de envio.
  if (parsed.data.NODE_ENV === 'production') {
    const faltando = [
      ...META_OBRIGATORIAS_EM_PRODUCAO,
      ...LGPD_OBRIGATORIAS_EM_PRODUCAO,
    ].filter((chave) => !parsed.data[chave]);

    if (parsed.data.CRIPTO_CHAVE === CRIPTO_CHAVE_DE_DESENVOLVIMENTO) {
      throw new Error(
        'Variaveis de ambiente invalidas:\n' +
          '  - CRIPTO_CHAVE: a chave de desenvolvimento nao pode ser usada em producao. ' +
          'Gere uma com: openssl rand -base64 32',
      );
    }

    if (faltando.length > 0) {
      throw new Error(
        `Variaveis de ambiente invalidas:\n${faltando
          .map((chave) => `  - ${chave}: obrigatoria quando NODE_ENV=production`)
          .join('\n')}`,
      );
    }
  }

  return { ...raw, ...parsed.data };
}
