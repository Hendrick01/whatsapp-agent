import { medirCheck } from './health.check';

describe('medirCheck', () => {
  it('reporta up e inclui os detalhes devolvidos pela checagem', async () => {
    const resultado = await medirCheck(async () => ({ waiting: 3 }));

    expect(resultado.status).toBe('up');
    expect(resultado.detalhes).toEqual({ waiting: 3 });
    expect(resultado.latenciaMs).toBeGreaterThanOrEqual(0);
  });

  it('omite detalhes quando a checagem nao devolve nada', async () => {
    const resultado = await medirCheck(async () => undefined);

    expect(resultado.status).toBe('up');
    expect(resultado.detalhes).toBeUndefined();
  });

  it('converte excecao em down preservando a mensagem', async () => {
    const resultado = await medirCheck(async () => {
      throw new Error('connection refused');
    });

    expect(resultado).toMatchObject({
      status: 'down',
      erro: 'connection refused',
    });
  });

  it('reporta down quando a checagem estoura o timeout', async () => {
    const resultado = await medirCheck(
      () => new Promise(() => {}), // nunca resolve
      20,
    );

    expect(resultado.status).toBe('down');
    expect(resultado.erro).toMatch(/timeout apos 20ms/);
  });
});
