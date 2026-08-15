import { PapelUsuario } from '@prisma/client';

/** Conteudo do access token. */
export interface JwtPayload {
  sub: string;
  clinicaId: string;
  papel: PapelUsuario;
  email: string;
}

/** Usuario resolvido pelo guard e anexado a requisicao. */
export interface UsuarioAutenticado {
  id: string;
  clinicaId: string;
  papel: PapelUsuario;
  email: string;
}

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
