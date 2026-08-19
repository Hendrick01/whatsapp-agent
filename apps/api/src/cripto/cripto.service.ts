import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { cifrar, decifrar, lerChave } from './cripto';

/**
 * Guarda a chave de `CRIPTO_CHAVE` e expoe as duas operacoes para quem precisa
 * cifrar fora do caminho do Prisma — hoje, o segredo TOTP do 2FA, que fica em
 * `usuarios` e nao passa pelo cliente escopado por clinica.
 *
 * A chave e lida no construtor: uma chave malformada derruba a API no boot, que
 * e onde o erro custa menos.
 */
@Injectable()
export class CriptoService {
  private readonly chave: Buffer;

  constructor(config: ConfigService) {
    this.chave = lerChave(config.getOrThrow<string>('criptoChave'));
  }

  /** Buffer da chave, para quem precisa passa-la adiante (extension do Prisma). */
  get chaveBruta(): Buffer {
    return this.chave;
  }

  cifrar(texto: string): string {
    return cifrar(texto, this.chave);
  }

  decifrar(valor: string): string {
    return decifrar(valor, this.chave);
  }
}
