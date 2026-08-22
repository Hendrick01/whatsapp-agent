import { ExecutionContext, HttpException, HttpStatus } from '@nestjs/common';
import { LimiteDeTentativasGuard } from './limite-tentativas.guard';
import { TentativasDeLoginService } from './tentativas.service';

describe('LimiteDeTentativasGuard (Fase 14.5)', () => {
  const tentativas = { segundosBloqueado: jest.fn() };
  const setHeader = jest.fn();

  const contexto = (corpo: unknown): ExecutionContext =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({ body: corpo, ip: '203.0.113.7' }),
        getResponse: () => ({ setHeader }),
      }),
    }) as unknown as ExecutionContext;

  const criar = () =>
    new LimiteDeTentativasGuard(
      tentativas as unknown as TentativasDeLoginService,
    );

  beforeEach(() => {
    jest.clearAllMocks();
    tentativas.segundosBloqueado.mockResolvedValue(0);
  });

  it('deixa passar quando nao ha bloqueio', async () => {
    await expect(
      criar().canActivate(contexto({ email: 'ana@clinica.local' })),
    ).resolves.toBe(true);
    expect(setHeader).not.toHaveBeenCalled();
  });

  it('recusa com 429 e diz quando voltar', async () => {
    tentativas.segundosBloqueado.mockResolvedValue(600);

    const promessa = criar().canActivate(
      contexto({ email: 'ana@clinica.local' }),
    );

    await expect(promessa).rejects.toBeInstanceOf(HttpException);
    await promessa.catch((erro: HttpException) => {
      expect(erro.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect(erro.message).toContain('10 minutos');
    });
    expect(setHeader).toHaveBeenCalledWith('Retry-After', '600');
  });

  it('confere e-mail, desafio e IP juntos', async () => {
    await criar().canActivate(
      contexto({ email: 'ana@clinica.local', desafio: 'jwt' }),
    );

    expect(tentativas.segundosBloqueado).toHaveBeenCalledWith({
      email: 'ana@clinica.local',
      desafio: 'jwt',
      ip: '203.0.113.7',
    });
  });

  it('sobrevive a corpo malformado: roda antes do ValidationPipe', async () => {
    // Sem isso um `{"email": {}}` derrubaria a rota de login com 500.
    await expect(
      criar().canActivate(contexto({ email: { $ne: null }, desafio: 42 })),
    ).resolves.toBe(true);
    expect(tentativas.segundosBloqueado).toHaveBeenCalledWith({
      email: null,
      desafio: null,
      ip: '203.0.113.7',
    });
  });

  it('corpo ausente nao quebra o guard', async () => {
    await expect(criar().canActivate(contexto(undefined))).resolves.toBe(true);
  });
});
