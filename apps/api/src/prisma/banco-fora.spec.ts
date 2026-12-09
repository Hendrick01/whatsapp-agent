import { ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  bancoForaDoAr,
  motivoDaQueda,
  respostaDeBancoFora,
} from './banco-fora';

const VERSAO = '6.19.3';
const conhecido = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('falhou', {
    code,
    clientVersion: VERSAO,
  });

describe('banco fora do ar (Lote 4)', () => {
  it.each(['P1001', 'P1002', 'P1008', 'P1017', 'P2024'])(
    '%s e queda do banco',
    (code) => {
      expect(bancoForaDoAr(conhecido(code))).toBe(true);
    },
  );

  it.each(['P2002', 'P2025', 'P2003'])(
    '%s e erro do pedido, nao queda',
    (code) => {
      expect(bancoForaDoAr(conhecido(code))).toBe(false);
    },
  );

  it('falha ao conectar e queda', () => {
    expect(
      bancoForaDoAr(
        new Prisma.PrismaClientInitializationError(
          "Can't reach database server at localhost:5432",
          VERSAO,
          'P1001',
        ),
      ),
    ).toBe(true);
  });

  it('erro sem codigo so conta quando a mensagem e de conexao', () => {
    const desconhecido = (mensagem: string) =>
      new Prisma.PrismaClientUnknownRequestError(mensagem, {
        clientVersion: VERSAO,
      });

    expect(
      bancoForaDoAr(desconhecido('Server has closed the connection.')),
    ).toBe(true);
    expect(bancoForaDoAr(desconhecido('syntax error at or near'))).toBe(false);
  });

  it('erro que nao e do Prisma nao conta', () => {
    expect(bancoForaDoAr(new Error('ECONNREFUSED'))).toBe(false);
    expect(bancoForaDoAr(undefined)).toBe(false);
  });

  it('o motivo do log pula o cabecalho do Prisma e traz o codigo', () => {
    // Formato real do Prisma 6, visto com o Postgres derrubado de verdade:
    // arquivo e trecho do codigo antes do motivo.
    const queda = new Prisma.PrismaClientKnownRequestError(
      [
        '',
        'Invalid `prisma.conversa.findMany()` invocation in',
        'C:\\app\\dist\\conversas\\conversas.service.js:51:49',
        '',
        '  50 const [conversas] = await Promise.all([',
        '→ 51   prisma.conversa.findMany(',
        "Can't reach database server at `127.0.0.1:5498`",
        '',
        'Please make sure your database server is running at `127.0.0.1:5498`.',
      ].join('\n'),
      { code: 'P1001', clientVersion: VERSAO },
    );

    expect(motivoDaQueda(queda)).toBe(
      "P1001 Can't reach database server at `127.0.0.1:5498`",
    );
    expect(
      motivoDaQueda(
        new Prisma.PrismaClientKnownRequestError(
          'Invalid `prisma.x.y()` invocation in\narquivo.js:1:1\n\nOperations timed out after `5s`',
          { code: 'P1008', clientVersion: VERSAO },
        ),
      ),
    ).toBe('P1008 Operations timed out after `5s`');
    expect(
      motivoDaQueda(
        new Prisma.PrismaClientInitializationError(
          'Timed out fetching a new connection',
          VERSAO,
          'P2024',
        ),
      ),
    ).toBe('P2024 Timed out fetching a new connection');
    expect(motivoDaQueda(new Error(''))).toBe('Error');
    expect(motivoDaQueda('texto')).toBe('texto');
  });

  it('a resposta e 503', () => {
    expect(respostaDeBancoFora()).toBeInstanceOf(ServiceUnavailableException);
    expect(respostaDeBancoFora().getStatus()).toBe(503);
  });
});
