import { PapelUsuario } from '@prisma/client';

/** Conteudo do access token. */
export interface JwtPayload {
  sub: string;
  clinicaId: string;
  papel: PapelUsuario;
  email: string;
  /**
   * Sessao aberta por um acesso de manutencao/suporte (ETP15). Vai no token
   * para que a auditoria registre tambem as leituras dessa sessao sem uma ida
   * extra ao banco por requisicao.
   */
  manutencao?: boolean;
  /**
   * Gestor que ainda nao ativou o 2FA obrigatorio. O token existe (senao nao
   * daria para cadastrar o segundo fator), mas so abre as rotas do proprio 2FA.
   */
  precisa2fa?: boolean;
  /** Senha temporaria definida por um admin: so abre a troca de senha. */
  deveTrocarSenha?: boolean;
}

/** Usuario resolvido pelo guard e anexado a requisicao. */
export interface UsuarioAutenticado {
  id: string;
  clinicaId: string;
  papel: PapelUsuario;
  email: string;
  manutencao?: boolean;
  precisa2fa?: boolean;
  deveTrocarSenha?: boolean;
}

export interface UsuarioPublico {
  id: string;
  nome: string;
  email: string;
  papel: PapelUsuario;
  ativo: boolean;
  clinicaId: string;
  /** 2FA ativo (ETP15). O painel usa para mostrar o estado na tela de seguranca. */
  doisFatoresAtivo: boolean;
  /** Precisa ativar o 2FA antes de usar o resto do sistema. */
  precisa2fa: boolean;
  /** Está com senha temporária: precisa trocá-la antes de usar o sistema. */
  deveTrocarSenha: boolean;
  /** Unidades que a pessoa atende (Lote 5). Vazio = todas. */
  unidadeIds: string[];
  /** Operador da plataforma (Lote 8): o painel mostra a area Plataforma. */
  operador: boolean;
}

/**
 * Sessao aberta. O refresh token nao viaja mais no corpo: desde esta fase ele e
 * entregue em cookie httpOnly (ETP15), fora do alcance de qualquer script da
 * pagina. O campo continua no tipo para o controller passa-lo ao cookie, e e
 * removido da resposta antes de sair.
 */
export interface Sessao {
  accessToken: string;
  refreshToken: string;
  usuario: UsuarioPublico;
}

/** Login de gestor com 2FA ativo: falta o segundo fator para abrir a sessao. */
export interface DesafioDeSegundoFator {
  desafio: string;
  expiraEmSegundos: number;
}

export type ResultadoDeLogin = Sessao | DesafioDeSegundoFator;

export function ehDesafio(
  resultado: ResultadoDeLogin,
): resultado is DesafioDeSegundoFator {
  return 'desafio' in resultado;
}
