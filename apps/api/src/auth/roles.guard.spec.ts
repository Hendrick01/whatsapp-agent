import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado } from './auth.types';
import { RolesGuard } from './roles.guard';

function contextoCom(usuario?: UsuarioAutenticado): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ usuario }) }),
    getHandler: () => undefined,
    getClass: () => undefined,
  } as unknown as ExecutionContext;
}

const atendente: UsuarioAutenticado = {
  id: 'u1',
  clinicaId: 'c1',
  papel: PapelUsuario.ATENDENTE,
  email: 'maria@clinica.local',
};

describe('RolesGuard', () => {
  const reflector = new Reflector();
  const guard = new RolesGuard(reflector);
  const exigir = (papeis?: PapelUsuario[]) =>
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(papeis);

  afterEach(() => jest.restoreAllMocks());

  it('libera rota sem @Roles para qualquer papel autenticado', () => {
    exigir(undefined);

    expect(guard.canActivate(contextoCom(atendente))).toBe(true);
  });

  it('libera quando o papel do usuario esta na lista', () => {
    exigir([PapelUsuario.ADMIN, PapelUsuario.ATENDENTE]);

    expect(guard.canActivate(contextoCom(atendente))).toBe(true);
  });

  it('bloqueia quando o papel nao esta na lista', () => {
    exigir([PapelUsuario.ADMIN]);

    expect(() => guard.canActivate(contextoCom(atendente))).toThrow(
      ForbiddenException,
    );
  });

  it('bloqueia quando nao ha usuario na requisicao', () => {
    exigir([PapelUsuario.ADMIN]);

    expect(() => guard.canActivate(contextoCom(undefined))).toThrow(
      ForbiddenException,
    );
  });
});
