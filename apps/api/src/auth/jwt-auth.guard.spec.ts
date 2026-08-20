import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado } from './auth.types';
import { PUBLIC_KEY, SESSAO_RESTRITA_KEY } from './decorators';
import { JwtAuthGuard } from './jwt-auth.guard';
import { TokenService } from './token.service';

const usuario: UsuarioAutenticado = {
  id: 'u1',
  clinicaId: 'c1',
  papel: PapelUsuario.ADMIN,
  email: 'admin@clinica.local',
};

function contextoCom(authorization?: string) {
  const request: { headers: Record<string, string>; usuario?: unknown } = {
    headers: authorization ? { authorization } : {},
  };

  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => undefined,
    getClass: () => undefined,
  } as unknown as ExecutionContext;

  return { context, request };
}

describe('JwtAuthGuard', () => {
  const reflector = new Reflector();
  const tokens = {
    verificarAccessToken: jest.fn(),
  } as unknown as TokenService;
  const guard = new JwtAuthGuard(reflector, tokens);

  const marcarPublica = (publica: boolean) =>
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(publica);

  beforeEach(() => jest.clearAllMocks());
  afterEach(() => jest.restoreAllMocks());

  it('libera rota marcada com @Public sem olhar o header', async () => {
    marcarPublica(true);
    const { context } = contextoCom();

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(tokens.verificarAccessToken).not.toHaveBeenCalled();
  });

  it('recusa quando o header Authorization esta ausente', async () => {
    marcarPublica(false);
    const { context } = contextoCom();

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('recusa quando o esquema nao e Bearer', async () => {
    marcarPublica(false);
    const { context } = contextoCom('Basic abc123');

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(tokens.verificarAccessToken).not.toHaveBeenCalled();
  });

  it('anexa o usuario a requisicao quando o token e valido', async () => {
    marcarPublica(false);
    jest.mocked(tokens.verificarAccessToken).mockResolvedValue(usuario);
    const { context, request } = contextoCom('Bearer token-valido');

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.usuario).toEqual(usuario);
    expect(tokens.verificarAccessToken).toHaveBeenCalledWith('token-valido');
  });

  it('propaga a falha de verificacao do token', async () => {
    marcarPublica(false);
    jest
      .mocked(tokens.verificarAccessToken)
      .mockRejectedValue(new UnauthorizedException('Token invalido'));
    const { context } = contextoCom('Bearer token-expirado');

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  describe('sessao restrita: 2FA pendente (ETP15) e senha temporaria (14.5)', () => {
    /** Responde por chave, para separar @Public de @PermiteSessaoRestrita. */
    const marcarMetadados = (valores: Record<string, unknown>) =>
      jest
        .spyOn(reflector, 'getAllAndOverride')
        .mockImplementation((chave: string) => valores[chave]);

    it('recusa rota comum enquanto o gestor nao ativa o segundo fator', async () => {
      marcarMetadados({ [PUBLIC_KEY]: false });
      (tokens.verificarAccessToken as jest.Mock).mockResolvedValue({
        ...usuario,
        precisa2fa: true,
      });
      const { context } = contextoCom('Bearer token');

      await expect(guard.canActivate(context)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('libera a rota marcada com @PermiteSessaoRestrita, senao nao haveria saida', async () => {
      marcarMetadados({
        [PUBLIC_KEY]: false,
        [SESSAO_RESTRITA_KEY]: true,
      });
      (tokens.verificarAccessToken as jest.Mock).mockResolvedValue({
        ...usuario,
        precisa2fa: true,
      });
      const { context } = contextoCom('Bearer token');

      await expect(guard.canActivate(context)).resolves.toBe(true);
    });

    it('bloqueia quem esta com senha temporaria (Fase 14.5)', async () => {
      marcarMetadados({ [PUBLIC_KEY]: false });
      (tokens.verificarAccessToken as jest.Mock).mockResolvedValue({
        ...usuario,
        deveTrocarSenha: true,
      });
      const { context } = contextoCom('Bearer token');

      await expect(guard.canActivate(context)).rejects.toThrow(
        /Defina uma senha nova/,
      );
    });

    it('a troca de senha continua alcancavel, senao nao haveria saida', async () => {
      marcarMetadados({
        [PUBLIC_KEY]: false,
        [SESSAO_RESTRITA_KEY]: true,
      });
      (tokens.verificarAccessToken as jest.Mock).mockResolvedValue({
        ...usuario,
        deveTrocarSenha: true,
      });
      const { context } = contextoCom('Bearer token');

      await expect(guard.canActivate(context)).resolves.toBe(true);
    });

    it('quem ja ativou passa normalmente', async () => {
      marcarMetadados({ [PUBLIC_KEY]: false });
      (tokens.verificarAccessToken as jest.Mock).mockResolvedValue(usuario);
      const { context } = contextoCom('Bearer token');

      await expect(guard.canActivate(context)).resolves.toBe(true);
    });
  });
});
