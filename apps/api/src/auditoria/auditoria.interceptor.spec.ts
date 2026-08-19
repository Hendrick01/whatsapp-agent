import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PapelUsuario } from '@prisma/client';
import { firstValueFrom, of, throwError } from 'rxjs';
import { UsuarioAutenticado } from '../auth/auth.types';
import { AUDITORIA_KEY, SEM_AUDITORIA_KEY } from './auditoria.decorators';
import {
  AuditoriaInterceptor,
  detalhesDaRequisicao,
  idDoRecurso,
  recursoDaRota,
  rotaDaRequisicao,
} from './auditoria.interceptor';
import { AuditoriaService } from './auditoria.service';

const ana: UsuarioAutenticado = {
  id: 'u1',
  clinicaId: 'c1',
  papel: PapelUsuario.ATENDENTE,
  email: 'ana@clinica.local',
};

describe('AuditoriaInterceptor (ETP15)', () => {
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const reflector = { getAllAndOverride: jest.fn() };

  function contexto(
    requisicao: Record<string, unknown>,
    statusCode = 200,
  ) {
    return {
      getType: () => 'http',
      getHandler: () => () => undefined,
      getClass: () => class {},
      switchToHttp: () => ({
        getRequest: () => ({
          get: () => 'jest',
          ip: '10.0.0.1',
          params: {},
          query: {},
          ...requisicao,
        }),
        getResponse: () => ({ statusCode }),
      }),
    } as never;
  }

  function criar(): AuditoriaInterceptor {
    return new AuditoriaInterceptor(
      auditoria as unknown as AuditoriaService,
      reflector as unknown as Reflector,
    );
  }

  beforeEach(() => {
    jest.clearAllMocks();
    reflector.getAllAndOverride.mockReturnValue(undefined);
  });

  async function executar(
    requisicao: Record<string, unknown>,
    resultado = of('ok'),
    statusCode = 200,
  ) {
    await firstValueFrom(
      criar().intercept(contexto(requisicao, statusCode), {
        handle: () => resultado,
      }),
    ).catch(() => undefined);
  }

  it('registra escrita autenticada', async () => {
    await executar({
      usuario: ana,
      method: 'POST',
      path: '/api/conversas/abc/responder',
      body: { texto: 'ola' },
    });

    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        clinicaId: 'c1',
        usuarioEmail: 'ana@clinica.local',
        recurso: 'conversas',
        statusHttp: 200,
      }),
    );
  });

  it('nunca copia o valor de um campo, so o nome', async () => {
    await executar({
      usuario: ana,
      method: 'POST',
      path: '/api/conversas/abc/responder',
      body: { texto: 'dor de dente ha tres dias' },
      query: { busca: 'Maria' },
    });

    const registro = auditoria.registrar.mock.calls[0][0];
    expect(registro.detalhes).toEqual({
      campos: ['texto'],
      filtros: ['busca'],
    });
    expect(JSON.stringify(registro)).not.toContain('dor de dente');
    expect(JSON.stringify(registro)).not.toContain('Maria');
  });

  it('deixa a falha para o filtro, para nao registrar em dobro', async () => {
    // O guard recusa antes de qualquer interceptor rodar, entao quem cobre o
    // acesso negado e o AuditoriaExceptionFilter.
    await executar(
      { usuario: ana, method: 'DELETE', path: '/api/lgpd/clientes/abc' },
      throwError(() => new ForbiddenException()),
    );

    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('nao registra leitura comum', async () => {
    await executar({ usuario: ana, method: 'GET', path: '/api/conversas' });

    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('registra leitura quando a rota pede', async () => {
    reflector.getAllAndOverride.mockImplementation((chave: string) =>
      chave === AUDITORIA_KEY ? { incluirLeitura: true } : undefined,
    );

    await executar({ usuario: ana, method: 'GET', path: '/api/lgpd' });

    expect(auditoria.registrar).toHaveBeenCalled();
  });

  it('registra tudo de uma sessao de manutencao, leitura inclusive', async () => {
    await executar({
      usuario: { ...ana, manutencao: true },
      method: 'GET',
      path: '/api/conversas',
    });

    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ manutencao: true }),
    );
  });

  it('nao registra rota publica (o webhook da Meta nao tem usuario)', async () => {
    await executar({ method: 'POST', path: '/api/webhooks/whatsapp' });

    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('respeita @SemAuditoria', async () => {
    reflector.getAllAndOverride.mockImplementation((chave: string) =>
      chave === SEM_AUDITORIA_KEY ? true : undefined,
    );

    await executar({ usuario: ana, method: 'PUT', path: '/api/fila/presenca' });

    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  describe('leitura da rota', () => {
    it('agrupa pela rota com parametro, nao pelo id concreto', () => {
      expect(
        rotaDaRequisicao({
          route: { path: '/:id/assumir' },
          baseUrl: '/api/fila',
          path: '/api/fila/abc/assumir',
        }),
      ).toBe('/api/fila/:id/assumir');
    });

    it('cai no caminho concreto quando nao ha rota casada', () => {
      expect(rotaDaRequisicao({ path: '/api/fila' })).toBe('/api/fila');
    });

    it('tira o prefixo /api para nomear o recurso', () => {
      expect(recursoDaRota({ path: '/api/agenda/consultas' })).toBe('agenda');
    });

    it('pega o id do recurso dos nomes usados nas rotas', () => {
      expect(idDoRecurso({ params: { clienteId: 'abc' } })).toBe('abc');
      expect(idDoRecurso({ params: {} })).toBeNull();
    });

    it('requisicao sem corpo nem filtro nao gera detalhes vazios', () => {
      expect(detalhesDaRequisicao({})).toBeUndefined();
    });
  });
});
