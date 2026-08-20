import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { DoisFatoresService } from '../auth/dois-fatores.service';
import { UsuarioAutenticado } from '../auth/auth.types';
import { conferirSenha } from '../auth/senha';
import { PrismaService } from '../prisma/prisma.service';
import { UsuariosService } from './usuarios.service';

const CLINICA = 'clinica-1';

const admin: UsuarioAutenticado = {
  id: 'admin-1',
  clinicaId: CLINICA,
  papel: PapelUsuario.ADMIN,
  email: 'admin@clinica.local',
};

function usuarioFake(sobrescreve: Record<string, unknown> = {}) {
  return {
    id: 'usuario-9',
    clinicaId: CLINICA,
    nome: 'Ana Atendente',
    email: 'ana@clinica.local',
    papel: PapelUsuario.ATENDENTE,
    ativo: true,
    deveTrocarSenha: false,
    totpAtivadoEm: null,
    ...sobrescreve,
  };
}

describe('UsuariosService — reset de senha (Fase 14.5)', () => {
  const usuario = { findFirst: jest.fn(), update: jest.fn() };
  const refreshToken = { updateMany: jest.fn() };
  const prisma = {
    usuario,
    refreshToken,
    $transaction: jest.fn(async (operacoes: unknown[]) => operacoes),
  };
  const doisFatores = { exigidoParaGestao: false };

  const criar = () =>
    new UsuariosService(
      prisma as unknown as PrismaService,
      doisFatores as unknown as DoisFatoresService,
    );

  beforeEach(() => {
    jest.clearAllMocks();
    usuario.findFirst.mockResolvedValue(usuarioFake());
    usuario.update.mockResolvedValue(usuarioFake());
  });

  it('devolve a senha temporaria uma unica vez, gerada pelo servidor', async () => {
    const { senhaTemporaria } = await criar().resetarSenha(admin, 'usuario-9');

    // Gerada aqui, e nao escolhida por quem reseta — mesmo desenho da
    // credencial de manutencao da ETP15.
    expect(senhaTemporaria).toHaveLength(12);
  });

  it('grava o hash da senha entregue, e nao a senha', async () => {
    const { senhaTemporaria } = await criar().resetarSenha(admin, 'usuario-9');

    const { data } = usuario.update.mock.calls[0][0];
    expect(data.senhaHash).not.toBe(senhaTemporaria);
    await expect(conferirSenha(senhaTemporaria, data.senhaHash)).resolves.toBe(
      true,
    );
  });

  it('marca a troca obrigatoria: senha que o admin conhece nao vale para sempre', async () => {
    await criar().resetarSenha(admin, 'usuario-9');

    expect(usuario.update.mock.calls[0][0].data.deveTrocarSenha).toBe(true);
  });

  it('derruba as sessoes abertas do usuario', async () => {
    await criar().resetarSenha(admin, 'usuario-9');

    expect(refreshToken.updateMany).toHaveBeenCalledWith({
      where: { usuarioId: 'usuario-9', revogadoEm: null },
      data: { revogadoEm: expect.any(Date) },
    });
  });

  it('recusa resetar a propria senha', async () => {
    // Permitir daria a um token roubado o poder de trocar a senha sem conhecer
    // a antiga; a troca normal (`/api/auth/senha`) exige a atual.
    usuario.findFirst.mockResolvedValue(usuarioFake({ id: admin.id }));

    await expect(criar().resetarSenha(admin, admin.id)).rejects.toThrow(
      ForbiddenException,
    );
    expect(usuario.update).not.toHaveBeenCalled();
  });

  it('nao alcanca usuario de outra clinica', async () => {
    usuario.findFirst.mockResolvedValue(null);

    await expect(criar().resetarSenha(admin, 'de-outra')).rejects.toThrow(
      NotFoundException,
    );
  });
});
