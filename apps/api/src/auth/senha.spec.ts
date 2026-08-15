import { conferirSenha, consumirTempoDeHash, gerarHashSenha } from './senha';

describe('senha', () => {
  it('gera um hash diferente do texto puro e confere a senha correta', async () => {
    const hash = await gerarHashSenha('senha-secreta');

    expect(hash).not.toBe('senha-secreta');
    await expect(conferirSenha('senha-secreta', hash)).resolves.toBe(true);
  });

  it('recusa senha errada', async () => {
    const hash = await gerarHashSenha('senha-secreta');

    await expect(conferirSenha('outra-senha', hash)).resolves.toBe(false);
  });

  it('gera hashes distintos para a mesma senha (salt por hash)', async () => {
    const [a, b] = await Promise.all([
      gerarHashSenha('mesma-senha'),
      gerarHashSenha('mesma-senha'),
    ]);

    expect(a).not.toBe(b);
  });

  it('consumirTempoDeHash nao lanca', async () => {
    await expect(consumirTempoDeHash()).resolves.toBeUndefined();
  });
});
