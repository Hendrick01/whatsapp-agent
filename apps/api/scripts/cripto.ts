/**
 * Apoio de criptografia para os scripts de verificacao (ETP15, Fase 14).
 *
 * Os scripts falam com o `PrismaClient` cru, sem a extension que cifra e decifra
 * os campos sensiveis — e e assim que devem continuar: e olhando a coluna como
 * ela esta no banco que se prova que o dado esta mesmo cifrado. O que eles
 * precisam e destas duas funcoes para montar e conferir os dados de teste.
 */
import { cifrar, decifrar, lerChave } from '../src/cripto/cripto';

export const CHAVE_DOS_SCRIPTS = lerChave(
  process.env.CRIPTO_CHAVE ?? 'ZGVzZW52b2x2aW1lbnRvLWNoYXZlLWxvY2FsLTMyYnk=',
);

/** Decifra o que veio do banco. Valor nulo continua nulo. */
export function abrir(valor: string | null | undefined): string | null {
  return valor == null ? null : decifrar(valor, CHAVE_DOS_SCRIPTS);
}

/** Cifra um valor para gravar direto pelo cliente cru. */
export function fechar(valor: string): string {
  return cifrar(valor, CHAVE_DOS_SCRIPTS);
}
