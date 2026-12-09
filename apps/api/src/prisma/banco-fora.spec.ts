import { ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { bancoForaDoAr, respostaDeBancoFora } from './banco-fora';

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

  it('a resposta e 503', () => {
    expect(respostaDeBancoFora()).toBeInstanceOf(ServiceUnavailableException);
    expect(respostaDeBancoFora().getStatus()).toBe(503);
  });
});
