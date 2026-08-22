import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { MAX_TENTATIVAS_POR_DESAFIO } from './limite-tentativas';
import { TentativasDeLoginService } from './tentativas.service';

const POLITICA = {
  maxPorConta: 3,
  maxPorIp: 5,
  janelaMinutos: 15,
  bloqueioMinutos: 10,
  bloqueioMaxMinutos: 30,
};

/**
 * Redis de mentira com o pouco que o servico usa. Guardar o TTL em vez de
 * simular o relogio basta: o que os testes conferem e qual chave ficou
 * bloqueada e por quanto tempo.
 */
class RedisFalso {
  readonly valores = new Map<string, number>();
  readonly prazos = new Map<string, number>();

  incr = jest.fn((chave: string): Promise<number> => {
    const valor = (this.valores.get(chave) ?? 0) + 1;
    this.valores.set(chave, valor);
    return Promise.resolve(valor);
  });

  expire = jest.fn((chave: string, segundos: number): Promise<number> => {
    this.prazos.set(chave, segundos);
    return Promise.resolve(1);
  });

  ttl = jest.fn((chave: string): Promise<number> =>
    // -2 e o que o Redis devolve para chave inexistente.
    Promise.resolve(this.valores.has(chave) ? (this.prazos.get(chave) ?? -1) : -2),
  );

  set = jest.fn(
    (chave: string, _valor: string, _ex: string, segundos: number) => {
      this.valores.set(chave, 1);
      this.prazos.set(chave, segundos);
      return Promise.resolve('OK');
    },
  );

  del = jest.fn((...chaves: string[]): Promise<number> => {
    let apagadas = 0;

    for (const chave of chaves) {
      apagadas += this.valores.delete(chave) ? 1 : 0;
      this.prazos.delete(chave);
    }

    return Promise.resolve(apagadas);
  });
}

describe('TentativasDeLoginService (Fase 14.5)', () => {
  let redis: RedisFalso;
  let servico: TentativasDeLoginService;

  const config = {
    getOrThrow: () => POLITICA,
  } as unknown as ConfigService;

  const criar = () =>
    new TentativasDeLoginService(redis as unknown as Redis, config);

  /** Repete a falha ate o numero pedido, devolvendo o ultimo bloqueio. */
  const errar = async (vezes: number, falha: Record<string, unknown> = {}) => {
    let bloqueio = 0;

    for (let i = 0; i < vezes; i += 1) {
      bloqueio = await servico.registrarFalha({
        email: 'ana@clinica.local',
        ip: '203.0.113.7',
        ...falha,
      });
    }

    return bloqueio;
  };

  beforeEach(() => {
    redis = new RedisFalso();
    servico = criar();
  });

  it('deixa passar enquanto ha tentativa sobrando', async () => {
    expect(await errar(POLITICA.maxPorConta - 1)).toBe(0);
    expect(
      await servico.segundosBloqueado({
        email: 'ana@clinica.local',
        ip: '203.0.113.7',
      }),
    ).toBe(0);
  });

  it('bloqueia a conta na tentativa que estoura o limite', async () => {
    expect(await errar(POLITICA.maxPorConta)).toBe(POLITICA.bloqueioMinutos * 60);

    expect(await servico.segundosBloqueado({ email: 'ana@clinica.local' })).toBe(
      POLITICA.bloqueioMinutos * 60,
    );
  });

  it('o e-mail e normalizado: maiusculas e espaco caem na mesma conta', async () => {
    await errar(POLITICA.maxPorConta, { email: 'ana@clinica.local' });

    expect(
      await servico.segundosBloqueado({ email: '  Ana@Clinica.Local ' }),
    ).toBeGreaterThan(0);
  });

  it('a reincidencia dobra o bloqueio e para no teto', async () => {
    await errar(POLITICA.maxPorConta);
    // O contador some junto com o bloqueio, entao a rodada seguinte recomeca.
    const segundo = await errar(POLITICA.maxPorConta);
    expect(segundo).toBe(POLITICA.bloqueioMinutos * 2 * 60);

    const terceiro = await errar(POLITICA.maxPorConta);
    expect(terceiro).toBe(POLITICA.bloqueioMaxMinutos * 60);
  });

  it('bloqueia por IP mesmo quando as contas sao diferentes', async () => {
    for (let i = 0; i < POLITICA.maxPorIp; i += 1) {
      await servico.registrarFalha({
        email: `pessoa${i}@clinica.local`,
        ip: '203.0.113.9',
      });
    }

    // Nenhuma conta chegou perto do proprio limite, mas o IP chegou.
    expect(
      await servico.segundosBloqueado({ email: 'pessoa0@clinica.local' }),
    ).toBe(0);
    expect(await servico.segundosBloqueado({ ip: '203.0.113.9' })).toBe(
      POLITICA.bloqueioMinutos * 60,
    );
  });

  it('o desafio de 2FA tem teto proprio, menor que o da senha', async () => {
    let bloqueio = 0;

    for (let i = 0; i < MAX_TENTATIVAS_POR_DESAFIO; i += 1) {
      bloqueio = await servico.registrarFalha({ desafio: 'jwt-do-desafio' });
    }

    expect(bloqueio).toBeGreaterThan(0);
    expect(
      await servico.segundosBloqueado({ desafio: 'jwt-do-desafio' }),
    ).toBeGreaterThan(0);
    // Outro desafio (outro login) comeca limpo.
    expect(await servico.segundosBloqueado({ desafio: 'outro' })).toBe(0);
  });

  it('nao guarda o token do desafio como chave', async () => {
    await servico.registrarFalha({ desafio: 'jwt-do-desafio' });

    const chaves = [...redis.valores.keys()].join(' ');
    expect(chaves).toContain('login:2fa:');
    expect(chaves).not.toContain('jwt-do-desafio');
  });

  it('o sucesso zera a conta mas preserva o contador do IP', async () => {
    await errar(POLITICA.maxPorConta - 1);
    await servico.registrarSucesso({ email: 'ana@clinica.local' });

    expect(redis.valores.get('login:conta:ana@clinica.local')).toBeUndefined();
    // Senao bastaria ter uma conta valida para limpar o rastro entre rodadas.
    expect(redis.valores.get('login:ip:203.0.113.7')).toBe(
      POLITICA.maxPorConta - 1,
    );
  });

  it('liberar a conta desfaz o bloqueio e a escalada, sem tocar no IP', async () => {
    await errar(POLITICA.maxPorConta);

    await servico.liberarConta('ana@clinica.local');

    expect(await servico.segundosBloqueado({ email: 'ana@clinica.local' })).toBe(0);
    // Escalada zerada: o proximo bloqueio volta a ser o mais curto.
    expect(await errar(POLITICA.maxPorConta, { ip: null })).toBe(
      POLITICA.bloqueioMinutos * 60,
    );
  });

  it('lista os segundos restantes por e-mail para a tela da equipe', async () => {
    await errar(POLITICA.maxPorConta);

    const situacao = await servico.bloqueiosPorEmail([
      'ana@clinica.local',
      'bruno@clinica.local',
    ]);

    expect(situacao.get('ana@clinica.local')).toBe(POLITICA.bloqueioMinutos * 60);
    expect(situacao.get('bruno@clinica.local')).toBe(0);
  });

  it('Redis fora do ar libera a tentativa em vez de travar a clinica', async () => {
    redis.incr.mockRejectedValue(new Error('sem conexao'));
    redis.ttl.mockRejectedValue(new Error('sem conexao'));

    await expect(errar(10)).resolves.toBe(0);
    await expect(
      servico.segundosBloqueado({ email: 'ana@clinica.local' }),
    ).resolves.toBe(0);
  });
});
