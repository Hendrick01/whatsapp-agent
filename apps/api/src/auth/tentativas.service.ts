import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import Redis from 'ioredis';
import { LoginConfig } from '../config/configuration';
import { REDIS_CLIENT } from '../redis/redis.module';
import {
  duracaoDoBloqueioEmSegundos,
  MAX_TENTATIVAS_POR_DESAFIO,
  MEMORIA_DE_BLOQUEIOS_EM_SEGUNDOS,
  mensagemDeBloqueio,
  PoliticaDeTentativas,
} from './limite-tentativas';

/**
 * Resposta 429 do limite de tentativas. Carrega os segundos para que quem tem
 * a resposta em maos (o guard, o controller) mande o `Retry-After`.
 */
export class BloqueioDeLoginException extends HttpException {
  constructor(readonly segundos: number) {
    super(mensagemDeBloqueio(segundos), HttpStatus.TOO_MANY_REQUESTS);
  }
}

/** De onde veio a tentativa. Alimenta o bloqueio por IP e a trilha da ETP15. */
export interface OrigemDaTentativa {
  ip?: string | null;
  userAgent?: string | null;
}

export interface FalhaDeLogin extends OrigemDaTentativa {
  /** E-mail digitado, exista ele ou nao. */
  email?: string | null;
  /** Desafio de 2FA, quando a falha foi na segunda etapa. */
  desafio?: string | null;
}

/**
 * Limite de tentativas de login (Fase 14.5, item 5).
 *
 * Conta falhas no Redis, que ja esta de pe pelas filas e e o unico lugar que
 * serve quando a API subir com mais de uma instancia — contador em memoria do
 * processo daria ao atacante tantos orcamentos quantos forem os containers.
 *
 * Tres contadores, com papeis diferentes:
 *   - **por conta**: e o que barra a forca bruta classica contra uma pessoa;
 *   - **por IP**: barra o inverso, uma senha comum espalhada por muitas contas,
 *     que nenhum contador por conta enxergaria;
 *   - **por desafio de 2FA**: 6 digitos morrem rapido sem um teto proprio.
 *
 * Escolhas que valem registrar:
 *
 * *Falha do Redis libera a tentativa.* Um Redis fora do ar nao pode virar uma
 * clinica inteira sem acesso ao painel; a falha vira log de erro (e o
 * healthcheck ja acusa). O contrario seria negar atendimento por causa de uma
 * dependencia de infraestrutura.
 *
 * *E-mail inexistente conta igual.* Se so o e-mail cadastrado fosse bloqueado,
 * o proprio 429 responderia "esta pessoa trabalha aqui" — o mesmo vazamento que
 * o `consumirTempoDeHash` do AuthService existe para evitar.
 *
 * *Bloquear a conta pelo e-mail deixa uma porta de incomodo*: quem sabe o
 * e-mail do admin consegue mante-lo bloqueado insistindo de proposito. E o
 * preco aceito — o bloqueio e temporario, escala so para quem insiste, e a
 * gestao pode liberar na hora pelo painel (`DELETE /api/usuarios/:id/bloqueio`).
 */
@Injectable()
export class TentativasDeLoginService {
  private readonly logger = new Logger(TentativasDeLoginService.name);
  private readonly politica: PoliticaDeTentativas;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    config: ConfigService,
  ) {
    this.politica = config.getOrThrow<LoginConfig>('login');
  }

  /**
   * Segundos que ainda faltam do bloqueio, ou 0 se a tentativa pode seguir.
   * Devolve o maior prazo entre os contadores que se aplicam.
   */
  async segundosBloqueado(alvo: {
    email?: string | null;
    desafio?: string | null;
    ip?: string | null;
  }): Promise<number> {
    const chaves = this.chavesDe(alvo);

    if (chaves.length === 0) {
      return 0;
    }

    try {
      const prazos = await Promise.all(
        chaves.map((chave) => this.redis.ttl(chaveDeBloqueio(chave))),
      );

      return Math.max(0, ...prazos);
    } catch (erro) {
      this.aviso('conferir o bloqueio', erro);
      return 0;
    }
  }

  /**
   * Soma mais uma falha aos contadores que se aplicam e bloqueia os que
   * estouraram. Devolve os segundos do bloqueio, ou 0 quando ainda ha tentativa
   * sobrando — e o AuthService que leva esse numero para a trilha da ETP15,
   * porque so ele sabe de qual clinica era a conta.
   */
  async registrarFalha(falha: FalhaDeLogin): Promise<number> {
    const limites: Array<{ chave: string; maximo: number }> = [];

    if (falha.email) {
      limites.push({
        chave: chaveDeConta(falha.email),
        maximo: this.politica.maxPorConta,
      });
    }

    if (falha.desafio) {
      limites.push({
        chave: chaveDeDesafio(falha.desafio),
        maximo: MAX_TENTATIVAS_POR_DESAFIO,
      });
    }

    if (falha.ip) {
      limites.push({
        chave: chaveDeIp(falha.ip),
        maximo: this.politica.maxPorIp,
      });
    }

    let bloqueado = 0;

    for (const limite of limites) {
      bloqueado = Math.max(bloqueado, await this.somarFalha(limite));
    }

    if (bloqueado > 0) {
      this.logger.warn(
        `Login bloqueado por ${bloqueado}s apos tentativas seguidas` +
          `${falha.email ? ` (conta ${falha.email})` : ''}` +
          `${falha.ip ? ` (ip ${falha.ip})` : ''}`,
      );
    }

    return bloqueado;
  }

  /**
   * Login concluido: zera o contador da conta e o do desafio.
   *
   * O contador do IP fica de pe. Acertar uma senha nao desfaz as falhas contra
   * as outras contas — se acertasse, bastaria ao atacante ter uma conta valida
   * para limpar o rastro entre as rodadas.
   */
  async registrarSucesso(alvo: {
    email?: string | null;
    desafio?: string | null;
  }): Promise<void> {
    const chaves = this.chavesDe({ ...alvo, ip: null });

    if (chaves.length === 0) {
      return;
    }

    try {
      await this.redis.del(...chaves);
    } catch (erro) {
      this.aviso('limpar as tentativas', erro);
    }
  }

  /** Libera a conta na hora (gestao no painel). Nao mexe no bloqueio por IP. */
  async liberarConta(email: string): Promise<void> {
    const chave = chaveDeConta(email);

    try {
      await this.redis.del(chave, chaveDeBloqueio(chave), chaveDeEscalada(chave));
    } catch (erro) {
      this.aviso('liberar a conta', erro);
    }
  }

  /** Segundos restantes de bloqueio por e-mail, para a lista da equipe. */
  async bloqueiosPorEmail(emails: string[]): Promise<Map<string, number>> {
    const situacao = new Map<string, number>();

    if (emails.length === 0) {
      return situacao;
    }

    try {
      const prazos = await Promise.all(
        emails.map((email) =>
          this.redis.ttl(chaveDeBloqueio(chaveDeConta(email))),
        ),
      );

      emails.forEach((email, indice) =>
        situacao.set(email, Math.max(0, prazos[indice])),
      );
    } catch (erro) {
      this.aviso('consultar os bloqueios', erro);
    }

    return situacao;
  }

  /**
   * Incrementa um contador e, quando ele estoura, cria o bloqueio. Devolve os
   * segundos do bloqueio (0 quando ainda ha tentativas sobrando).
   */
  private async somarFalha(limite: {
    chave: string;
    maximo: number;
  }): Promise<number> {
    const janela = this.politica.janelaMinutos * 60;

    try {
      const tentativas = await this.redis.incr(limite.chave);

      if (tentativas === 1) {
        await this.redis.expire(limite.chave, janela);
      }

      if (tentativas < limite.maximo) {
        return 0;
      }

      // A escalada lembra dos bloqueios do dia; o contador de tentativas some
      // junto com o bloqueio para que a proxima rodada comece do zero.
      const reincidencia = await this.redis.incr(chaveDeEscalada(limite.chave));
      await this.redis.expire(
        chaveDeEscalada(limite.chave),
        MEMORIA_DE_BLOQUEIOS_EM_SEGUNDOS,
      );

      const segundos = duracaoDoBloqueioEmSegundos(
        reincidencia - 1,
        this.politica,
      );

      await this.redis.set(
        chaveDeBloqueio(limite.chave),
        String(tentativas),
        'EX',
        segundos,
      );
      await this.redis.del(limite.chave);

      return segundos;
    } catch (erro) {
      this.aviso('registrar a tentativa', erro);
      return 0;
    }
  }

  private chavesDe(alvo: {
    email?: string | null;
    desafio?: string | null;
    ip?: string | null;
  }): string[] {
    return [
      ...(alvo.email ? [chaveDeConta(alvo.email)] : []),
      ...(alvo.desafio ? [chaveDeDesafio(alvo.desafio)] : []),
      ...(alvo.ip ? [chaveDeIp(alvo.ip)] : []),
    ];
  }

  private aviso(acao: string, erro: unknown): void {
    // Nao derruba o login: ver o cabecalho da classe.
    this.logger.error(
      `Falha ao ${acao} no Redis (o login segue liberado): ${
        erro instanceof Error ? erro.message : String(erro)
      }`,
    );
  }
}

/** E-mail normalizado do mesmo jeito que o AuthService normaliza para buscar. */
export function normalizarEmail(email: string): string {
  return email.toLowerCase().trim();
}

const chaveDeConta = (email: string): string =>
  `login:conta:${normalizarEmail(email)}`;

const chaveDeIp = (ip: string): string => `login:ip:${ip}`;

/**
 * O desafio e um JWT: guardar o token inteiro como chave colocaria uma
 * credencial viva no Redis sem necessidade. O hash identifica igual.
 */
const chaveDeDesafio = (desafio: string): string =>
  `login:2fa:${createHash('sha256').update(desafio).digest('hex').slice(0, 32)}`;

const chaveDeBloqueio = (chave: string): string => `${chave}:bloqueio`;
const chaveDeEscalada = (chave: string): string => `${chave}:bloqueios`;
