import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { DoisFatoresService } from '../auth/dois-fatores.service';
import { PrismaService } from '../prisma/prisma.service';
import { OperadorGuard } from './operador.guard';

const USUARIO: UsuarioAutenticado = {
  id: 'u1',
  clinicaId: 'c1',
  papel: PapelUsuario.ADMIN,
  email: 'dona@plataforma.local',
};

function contexto(usuario: UsuarioAutenticado | undefined): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ usuario }) }),
  } as unknown as ExecutionContext;
}

describe('OperadorGuard (Lote 8)', () => {
  const findUnique = jest.fn();
  const prisma = { usuario: { findUnique } } as unknown as PrismaService;
  const guard = (exigido2fa: boolean) =>
    new OperadorGuard(prisma, {
      exigidoParaGestao: exigido2fa,
    } as unknown as DoisFatoresService);

  beforeEach(() => findUnique.mockReset());

  it('deixa passar o operador ativo com 2FA', async () => {
    findUnique.mockResolvedValue({
      operador: true,
      ativo: true,
      totpAtivadoEm: new Date(),
    });

    await expect(guard(true).canActivate(contexto(USUARIO))).resolves.toBe(true);
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 'u1' },
      select: { operador: true, ativo: true, totpAtivadoEm: true },
    });
  });

  it('barra quem nao tem a marca, mesmo sendo ADMIN da empresa', async () => {
    findUnique.mockResolvedValue({
      operador: false,
      ativo: true,
      totpAtivadoEm: new Date(),
    });

    await expect(guard(true).canActivate(contexto(USUARIO))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('barra o operador desativado', async () => {
    findUnique.mockResolvedValue({
      operador: true,
      ativo: false,
      totpAtivadoEm: new Date(),
    });

    await expect(guard(false).canActivate(contexto(USUARIO))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('exige o 2FA quando o ambiente exige da gestao', async () => {
    findUnique.mockResolvedValue({
      operador: true,
      ativo: true,
      totpAtivadoEm: null,
    });

    await expect(guard(true).canActivate(contexto(USUARIO))).rejects.toThrow(
      /duas etapas/,
    );
    await expect(guard(false).canActivate(contexto(USUARIO))).resolves.toBe(
      true,
    );
  });

  it('conta de manutencao nunca entra, nem consulta o banco', async () => {
    await expect(
      guard(false).canActivate(contexto({ ...USUARIO, manutencao: true })),
    ).rejects.toThrow(ForbiddenException);
    await expect(guard(false).canActivate(contexto(undefined))).rejects.toThrow(
      ForbiddenException,
    );
    expect(findUnique).not.toHaveBeenCalled();
  });
});
