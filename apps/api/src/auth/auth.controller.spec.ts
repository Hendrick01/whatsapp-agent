import { ConfigService } from '@nestjs/config';
import { PapelUsuario } from '@prisma/client';
import type { Response } from 'express';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { Sessao, UsuarioAutenticado } from './auth.types';
import { CAMINHO_COOKIE_REFRESH, COOKIE_REFRESH } from './cookies';
import { DoisFatoresService } from './dois-fatores.service';

const usuario: UsuarioAutenticado = {
  id: 'u1',
  clinicaId: 'c1',
  papel: PapelUsuario.ATENDENTE,
  email: 'ana@clinica.local',
  deveTrocarSenha: true,
};

const sessao: Sessao = {
  accessToken: 'acesso-novo',
  refreshToken: 'refresh-novo',
  usuario: {
    id: 'u1',
    nome: 'Ana',
    email: 'ana@clinica.local',
    papel: PapelUsuario.ATENDENTE,
    ativo: true,
    clinicaId: 'c1',
    doisFatoresAtivo: false,
    precisa2fa: false,
    deveTrocarSenha: false,
    unidadeIds: [],
    operador: false,
  },
};

describe('AuthController', () => {
  const auth = { alterarSenha: jest.fn() };
  const resposta = { cookie: jest.fn() };
  const config = {
    getOrThrow: (chave: string) =>
      chave === 'env' ? 'production' : { refreshExpiresInDays: 7 },
  };

  const criarController = () =>
    new AuthController(
      auth as unknown as AuthService,
      {} as DoisFatoresService,
      config as unknown as ConfigService,
    );

  beforeEach(() => jest.clearAllMocks());

  it('a troca de senha entrega a sessao nova: acesso no corpo, refresh so no cookie (Lote 17)', async () => {
    auth.alterarSenha.mockResolvedValue(sessao);

    const corpo = await criarController().alterarSenha(
      usuario,
      { senhaAtual: 'temporaria', novaSenha: 'senha-nova-123' },
      resposta as unknown as Response,
    );

    expect(auth.alterarSenha).toHaveBeenCalledWith(
      'u1',
      'temporaria',
      'senha-nova-123',
    );
    expect(corpo).toEqual({
      accessToken: 'acesso-novo',
      usuario: sessao.usuario,
    });
    expect(JSON.stringify(corpo)).not.toContain('refresh-novo');
    expect(resposta.cookie).toHaveBeenCalledWith(
      COOKIE_REFRESH,
      'refresh-novo',
      expect.objectContaining({
        httpOnly: true,
        secure: true,
        path: CAMINHO_COOKIE_REFRESH,
      }),
    );
  });

  it('a troca recusada nao mexe no cookie de quem tentou', async () => {
    auth.alterarSenha.mockRejectedValue(new Error('Senha atual incorreta'));

    await expect(
      criarController().alterarSenha(
        usuario,
        { senhaAtual: 'errada', novaSenha: 'senha-nova-123' },
        resposta as unknown as Response,
      ),
    ).rejects.toThrow('Senha atual incorreta');
    expect(resposta.cookie).not.toHaveBeenCalled();
  });
});
