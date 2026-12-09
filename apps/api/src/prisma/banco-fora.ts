import { ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/**
 * Postgres fora do ar por alguns segundos (Lote 4, armadilha 12 do guia).
 *
 * Sem isto, cada pedido durante a queda virava um 500 generico, e o painel
 * mostrava "erro inesperado" como se fosse defeito. Com isto, a resposta e um
 * 503 com `Retry-After`: o cliente sabe que e passageiro, o Nginx e o
 * monitoramento tambem, e nada e gravado na trilha de auditoria (que mora no
 * mesmo banco). Quando o Postgres volta, o pool do Prisma abre conexao nova no
 * pedido seguinte: nao ha estado para limpar.
 */

/**
 * Codigos do Prisma que dizem "o banco nao respondeu", e nao "o pedido estava
 * errado": P1001 nao alcanca o servidor, P1002 e P1008 estouraram o tempo,
 * P1017 o servidor fechou a conexao, P2024 o pool nao conseguiu conexao.
 */
export const CODIGOS_DE_BANCO_FORA: ReadonlySet<string> = new Set([
  'P1001',
  'P1002',
  'P1008',
  'P1017',
  'P2024',
]);

/** Segundos sugeridos no `Retry-After`. */
export const ESPERA_SUGERIDA_S = 5;

/** Mensagem do driver quando a queda chega sem codigo conhecido. */
const SINAIS_DE_QUEDA =
  /can't reach database server|server has closed the connection|connection refused|econnrefused|timed out fetching a new connection/i;

export function bancoForaDoAr(erro: unknown): boolean {
  if (erro instanceof Prisma.PrismaClientInitializationError) {
    return true;
  }

  if (erro instanceof Prisma.PrismaClientKnownRequestError) {
    return CODIGOS_DE_BANCO_FORA.has(erro.code);
  }

  if (erro instanceof Prisma.PrismaClientUnknownRequestError) {
    return SINAIS_DE_QUEDA.test(erro.message);
  }

  return false;
}

/**
 * Motivo da queda em uma linha, para o log. A mensagem do Prisma comeca com
 * "Invalid `prisma.x.y()` invocation in", o arquivo e um trecho do codigo; o
 * motivo de verdade ("Can't reach database server at ...") vem no fim.
 */
export function motivoDaQueda(erro: unknown): string {
  if (!(erro instanceof Error)) return String(erro);

  const linhas = erro.message
    .split('\n')
    .map((trecho) => trecho.trim())
    .filter((trecho) => trecho && !trecho.startsWith('Invalid `'));
  const linha =
    linhas.find((trecho) => SINAIS_DE_QUEDA.test(trecho)) ??
    linhas[linhas.length - 1] ??
    erro.name;
  const codigo =
    erro instanceof Prisma.PrismaClientKnownRequestError
      ? erro.code
      : erro instanceof Prisma.PrismaClientInitializationError
        ? erro.errorCode
        : undefined;

  return codigo ? `${codigo} ${linha}` : linha;
}

export function respostaDeBancoFora(): ServiceUnavailableException {
  return new ServiceUnavailableException(
    'O banco de dados não respondeu. Tente de novo em alguns segundos.',
  );
}
