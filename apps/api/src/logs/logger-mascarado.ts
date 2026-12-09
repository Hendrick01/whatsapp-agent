import { ConsoleLogger } from '@nestjs/common';
import { mascararDadosDoLog } from './mascarar';

const mascarar = (mensagem: unknown): unknown =>
  typeof mensagem === 'string' ? mascararDadosDoLog(mensagem) : mensagem;

/**
 * Logger do Nest com a mascara de telefone (Lote 4). Fica em `main.ts`, entao
 * vale para todo `new Logger(...)` da API, inclusive os que ainda nao
 * existem: quem escrever um log novo com telefone nao vaza o numero.
 */
export class LoggerMascarado extends ConsoleLogger {
  log(mensagem: unknown, ...resto: unknown[]): void {
    super.log(mascarar(mensagem), ...(resto as [string?]));
  }

  warn(mensagem: unknown, ...resto: unknown[]): void {
    super.warn(mascarar(mensagem), ...(resto as [string?]));
  }

  error(mensagem: unknown, ...resto: unknown[]): void {
    super.error(
      mascarar(mensagem),
      ...(resto.map(mascarar) as [string?, string?]),
    );
  }

  debug(mensagem: unknown, ...resto: unknown[]): void {
    super.debug(mascarar(mensagem), ...(resto as [string?]));
  }

  verbose(mensagem: unknown, ...resto: unknown[]): void {
    super.verbose(mascarar(mensagem), ...(resto as [string?]));
  }

  fatal(mensagem: unknown, ...resto: unknown[]): void {
    super.fatal(mascarar(mensagem), ...(resto as [string?]));
  }
}
