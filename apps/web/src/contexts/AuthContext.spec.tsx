import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { definirSessao, obterAccessToken } from '../lib/api';
import type { Sessao } from '../types';
import { AuthProvider, useAuth } from './AuthContext';

const pessoa: Sessao['usuario'] = {
  id: 'u1',
  nome: 'Ana',
  email: 'ana@clinica.local',
  papel: 'SUPERVISOR',
  ativo: true,
  clinicaId: 'c1',
  doisFatoresAtivo: false,
  precisa2fa: false,
  deveTrocarSenha: false,
  unidadeIds: [],
  operador: false,
};

const resposta = (corpo: unknown, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => corpo,
  }) as Response;

/** Servidor de mentira: cada rota responde com a sua fila, na ordem. */
function servidor(rotas: Record<string, Response[]>) {
  const buscar = vi.fn(async (caminho: string) => {
    const proxima = rotas[caminho]?.shift();
    if (!proxima) throw new Error(`Chamada inesperada: ${caminho}`);
    return proxima;
  });
  vi.stubGlobal('fetch', buscar);
}

function Tela() {
  const { usuario, carregando, trocarSenha } = useAuth();

  if (carregando) return <p>carregando</p>;
  if (!usuario) return <p>login</p>;

  return (
    <>
      <p>{usuario.deveTrocarSenha || usuario.precisa2fa ? 'restrita' : 'painel'}</p>
      <button onClick={() => void trocarSenha('temporaria', 'senha-nova-123')}>
        trocar
      </button>
    </>
  );
}

const abrir = () =>
  render(
    <AuthProvider>
      <Tela />
    </AuthProvider>,
  );

describe('AuthContext: saida da sessao restrita (Lote 17)', () => {
  beforeEach(() => definirSessao(null));

  it('trocar a senha temporaria solta o painel ja com o acesso novo', async () => {
    const temporaria = { ...pessoa, deveTrocarSenha: true };
    servidor({
      '/api/auth/refresh': [
        resposta({ accessToken: 'restrito', usuario: temporaria }),
      ],
      '/api/auth/me': [resposta(temporaria)],
      '/api/auth/senha': [resposta({ accessToken: 'livre', usuario: pessoa })],
    });

    abrir();
    expect(await screen.findByText('restrita')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'trocar' }));

    expect(await screen.findByText('painel')).toBeInTheDocument();
    expect(obterAccessToken()).toBe('livre');
  });
});
