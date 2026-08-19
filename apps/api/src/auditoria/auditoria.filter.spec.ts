import {
  ArgumentsHost,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { AuditoriaExceptionFilter } from './auditoria.filter';
import { AuditoriaService } from './auditoria.service';

const ana: UsuarioAutenticado = {
  id: 'u1',
  clinicaId: 'c1',
  papel: PapelUsuario.ATENDENTE,
  email: 'ana@clinica.local',
};

describe('AuditoriaExceptionFilter (ETP15)', () => {
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  let filtro: AuditoriaExceptionFilter;
  let superCatch: jest.SpyInstance;

  function host(requisicao: Record<string, unknown>): ArgumentsHost {
    return {
      getType: () => 'http',
      switchToHttp: () => ({
        getRequest: () => ({
          get: () => 'jest',
          ip: '10.0.0.1',
          params: {},
          query: {},
          ...requisicao,
        }),
        getResponse: () => ({}),
      }),
    } as unknown as ArgumentsHost;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    filtro = new AuditoriaExceptionFilter(
      auditoria as unknown as AuditoriaService,
    );
    // A resposta em si e a do Nest; aqui interessa so o que vai para a trilha.
    superCatch = jest
      .spyOn(
        Object.getPrototypeOf(
          Object.getPrototypeOf(filtro),
        ) as { catch: () => void },
        'catch',
      )
      .mockImplementation(() => undefined);
  });

  afterEach(() => superCatch.mockRestore());

  it('registra o 403 que o guard recusou — o caso que o interceptor nao ve', () => {
    filtro.catch(
      new ForbiddenException(),
      host({ usuario: ana, method: 'GET', path: '/api/auditoria' }),
    );

    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        usuarioEmail: 'ana@clinica.local',
        acao: 'GET /api/auditoria',
        recurso: 'auditoria',
        statusHttp: 403,
      }),
    );
  });

  it('registra leitura negada tambem, ao contrario do caminho de sucesso', () => {
    filtro.catch(
      new ForbiddenException(),
      host({ usuario: ana, method: 'GET', path: '/api/lgpd' }),
    );

    expect(auditoria.registrar).toHaveBeenCalled();
  });

  it('erro inesperado entra como 500', () => {
    filtro.catch(
      new Error('estourou'),
      host({ usuario: ana, method: 'POST', path: '/api/conversas' }),
    );

    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ statusHttp: 500 }),
    );
  });

  it('marca a falha ocorrida sob acesso de manutencao', () => {
    filtro.catch(
      new ForbiddenException(),
      host({
        usuario: { ...ana, manutencao: true },
        method: 'DELETE',
        path: '/api/lgpd/clientes/abc',
      }),
    );

    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ manutencao: true }),
    );
  });

  it('nao registra sem usuario: token invalido nao tem quem auditar', () => {
    filtro.catch(
      new UnauthorizedException(),
      host({ method: 'GET', path: '/api/conversas' }),
    );

    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('sempre delega a resposta para o tratamento padrao do Nest', () => {
    filtro.catch(
      new ForbiddenException(),
      host({ usuario: ana, method: 'GET', path: '/api/auditoria' }),
    );

    expect(superCatch).toHaveBeenCalled();
  });
});
