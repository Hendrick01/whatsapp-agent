import { parseCorsOrigins } from './cors';
import { envSchema } from './env.validation';

export interface RedisConfig {
  host: string;
  port: number;
  password?: string;
}

export interface JwtConfig {
  secret: string;
  accessExpiresInMinutes: number;
  refreshExpiresInDays: number;
}

export interface MetaConfig {
  appSecret: string;
  verifyToken: string;
  accessToken: string;
  phoneNumberId: string;
  wabaId: string;
  /**
   * Quanto esperar a Graph antes de desistir (Lote 2). Upload e download de
   * arquivo esperam quatro vezes isso. Sem teto, uma conexao pendurada segura
   * um worker da fila para sempre.
   */
  tempoLimiteMs?: number;
}

/** Endurecimento da ETP15 (LGPD): retencao, 2FA e acesso de manutencao. */
export interface LgpdConfig {
  exigir2faGestao: boolean;
  retencaoLeadMeses: number;
  retencaoPacienteMeses: number;
  retencaoRecusaDias: number;
  manutencaoMaxHoras: number;
}

/** Limite de tentativas de login (Fase 14.5). */
export interface LoginConfig {
  maxPorConta: number;
  maxPorIp: number;
  janelaMinutos: number;
  bloqueioMinutos: number;
  bloqueioMaxMinutos: number;
}

/** Custo das mensagens na Meta (Lote 1). */
export interface CustoMetaConfig {
  /** Reais por mensagem cobrada, pela categoria do `pricing` da Meta. */
  precos: Record<string, number>;
  /**
   * Teto do mes por clinica; `null` = sem aviso. Desde o Lote 9 e o padrao:
   * o operador pode dar um teto proprio a cada empresa.
   */
  alertaMensal: number | null;
}

/** Midia recebida do paciente (Fase 15). */
export interface MidiaConfig {
  pasta: string;
  tamanhoMaximoBytes: number;
}

/**
 * Modelo de IA do assistente (Lote 3). Contrato de chat do OpenAI; a URL e o
 * endereco completo do POST (`.../v1/chat/completions`). Vazia = assistente
 * parado em todas as clinicas, qualquer que seja o modo escolhido.
 */
export interface IaConfig {
  url: string;
  modelo: string;
  chave: string;
  tempoLimiteMs: number;
}

/**
 * Transcricao de audio (Lote 3). Contrato do OpenAI (`.../v1/audio/
 * transcriptions`, multipart). Vazia = transcricao parada em todas as
 * clinicas, mesmo com a chave ligada.
 */
export interface TranscricaoConfig {
  url: string;
  modelo: string;
  chave: string;
  tempoLimiteMs: number;
}

/**
 * Quem responde pelas paginas publicas de privacidade e de exclusao de dados
 * (Lote 4), que a Meta exige para publicar o app. Vazio deixa a pagina no ar
 * com o aviso de configuracao incompleta.
 */
export interface PrivacidadeConfig {
  operador: string;
  documento: string;
  contato: string;
  encarregado: string;
}

export interface AppConfig {
  env: string;
  port: number;
  corsOrigins: string[];
  database: { url: string };
  redis: RedisConfig;
  jwt: JwtConfig;
  meta: MetaConfig;
  criptoChave: string;
  lgpd: LgpdConfig;
  login: LoginConfig;
  midia: MidiaConfig;
  ia: IaConfig;
  transcricao: TranscricaoConfig;
  privacidade: PrivacidadeConfig;
  custoMeta: CustoMetaConfig;
  trustProxy: string;
}

/**
 * Configuracao tipada exposta pelo ConfigService. Os defaults vivem so no
 * `envSchema` — aqui apenas mapeamos as variaveis para a forma que a aplicacao
 * consome.
 */
export const configuration = (): AppConfig => {
  const env = envSchema.parse(process.env);

  return {
    env: env.NODE_ENV,
    port: env.PORT,
    corsOrigins: parseCorsOrigins(env.CORS_ORIGINS),
    database: { url: env.DATABASE_URL },
    redis: {
      host: env.REDIS_HOST,
      port: env.REDIS_PORT,
      password: env.REDIS_PASSWORD || undefined,
    },
    jwt: {
      secret: env.JWT_SECRET,
      accessExpiresInMinutes: env.JWT_ACCESS_EXPIRES_IN_MINUTES,
      refreshExpiresInDays: env.JWT_REFRESH_EXPIRES_IN_DAYS,
    },
    meta: {
      appSecret: env.META_APP_SECRET,
      verifyToken: env.META_VERIFY_TOKEN,
      accessToken: env.META_ACCESS_TOKEN,
      phoneNumberId: env.META_PHONE_NUMBER_ID,
      wabaId: env.META_WABA_ID,
      tempoLimiteMs: env.META_TEMPO_LIMITE_MS,
    },
    criptoChave: env.CRIPTO_CHAVE,
    lgpd: {
      // Sem valor explicito, producao exige e desenvolvimento nao: e o unico
      // default que nao trava o ambiente local nem afrouxa o de verdade.
      exigir2faGestao:
        env.EXIGIR_2FA_GESTAO === undefined
          ? env.NODE_ENV === 'production'
          : env.EXIGIR_2FA_GESTAO === 'true',
      retencaoLeadMeses: env.RETENCAO_LEAD_MESES,
      retencaoPacienteMeses: env.RETENCAO_PACIENTE_MESES,
      retencaoRecusaDias: env.RETENCAO_RECUSA_DIAS,
      manutencaoMaxHoras: env.MANUTENCAO_MAX_HORAS,
    },
    login: {
      maxPorConta: env.LOGIN_MAX_TENTATIVAS,
      maxPorIp: env.LOGIN_MAX_TENTATIVAS_IP,
      janelaMinutos: env.LOGIN_JANELA_MINUTOS,
      bloqueioMinutos: env.LOGIN_BLOQUEIO_MINUTOS,
      bloqueioMaxMinutos: env.LOGIN_BLOQUEIO_MAX_MINUTOS,
    },
    midia: {
      pasta: env.MIDIA_DIR,
      tamanhoMaximoBytes: env.MIDIA_TAMANHO_MAXIMO_MB * 1024 * 1024,
    },
    ia: {
      url: env.IA_URL,
      modelo: env.IA_MODELO,
      chave: env.IA_CHAVE,
      tempoLimiteMs: env.IA_TEMPO_LIMITE_MS,
    },
    transcricao: {
      url: env.TRANSCRICAO_URL,
      modelo: env.TRANSCRICAO_MODELO,
      chave: env.TRANSCRICAO_CHAVE,
      tempoLimiteMs: env.TRANSCRICAO_TEMPO_LIMITE_MS,
    },
    privacidade: {
      operador: env.OPERADOR_NOME,
      documento: env.OPERADOR_DOCUMENTO,
      contato: env.PRIVACIDADE_CONTATO,
      encarregado: env.ENCARREGADO_NOME,
    },
    custoMeta: {
      // Chaves iguais as categorias que a Meta manda em `pricing.category`.
      precos: {
        marketing: env.META_PRECO_MARKETING,
        utility: env.META_PRECO_UTILITY,
        authentication: env.META_PRECO_AUTHENTICATION,
        service: env.META_PRECO_SERVICE,
      },
      alertaMensal: env.META_ALERTA_CUSTO_MES > 0 ? env.META_ALERTA_CUSTO_MES : null,
    },
    trustProxy: env.TRUST_PROXY,
  };
};
