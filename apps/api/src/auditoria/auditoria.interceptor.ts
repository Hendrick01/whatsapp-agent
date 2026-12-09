import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { Observable, tap } from 'rxjs';
import { UsuarioAutenticado } from '../auth/auth.types';
import {
  AUDITORIA_KEY,
  ConfigDeAuditoria,
  SEM_AUDITORIA_KEY,
} from './auditoria.decorators';
import { AuditoriaService } from './auditoria.service';

const METODOS_DE_ESCRITA = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Campos que a trilha nunca copia. Ver a regra no `AuditoriaService`: o registro
 * guarda o **nome** dos campos tocados, nunca o valor. A lista existe so para o
 * caso de alguem passar a incluir valores em algum detalhe futuro.
 */
export const CAMPOS_NUNCA_REGISTRADOS = [
  'senha',
  'senhaAtual',
  'novaSenha',
  'codigo',
  'texto',
  'nome',
  'email',
  'telefone',
  'observacoes',
  'observacao',
  'tratamento',
  'procedimento',
  'busca',
  'metaAccessToken',
  'accessToken',
] as const;

/**
 * Alimenta a trilha de auditoria da ETP15 a partir das requisicoes.
 *
 * Cuida do **caminho de sucesso**; a requisicao que falha e registrada pelo
 * `AuditoriaExceptionFilter`, que alcanca tambem o que morre no guard, antes de
 * qualquer interceptor rodar.
 *
 * O que entra:
 *   - toda escrita autenticada (POST/PUT/PATCH/DELETE);
 *   - toda requisicao feita sob acesso de manutencao, leitura inclusive: e o
 *     unico caso em que a etapa pede o registro do que foi apenas visto;
 *   - leituras marcadas com `@Auditar({ incluirLeitura: true })`.
 *
 * O que fica de fora: rota publica (o webhook da Meta chega dezenas de vezes por
 * conversa e nao tem usuario), e o que estiver marcado com `@SemAuditoria()`.
 */
@Injectable()
export class AuditoriaInterceptor implements NestInterceptor {
  constructor(
    private readonly auditoria: AuditoriaService,
    private readonly reflector: Reflector,
  ) {}

  intercept(contexto: ExecutionContext, proximo: CallHandler): Observable<unknown> {
    if (contexto.getType() !== 'http') {
      return proximo.handle();
    }

    const http = contexto.switchToHttp();
    const requisicao = http.getRequest<
      Request & { usuario?: UsuarioAutenticado }
    >();
    const usuario = requisicao.usuario;

    if (!usuario) {
      return proximo.handle();
    }

    const ignorar = this.reflector.getAllAndOverride<boolean>(
      SEM_AUDITORIA_KEY,
      [contexto.getHandler(), contexto.getClass()],
    );

    if (ignorar) {
      return proximo.handle();
    }

    const config =
      this.reflector.getAllAndOverride<ConfigDeAuditoria>(AUDITORIA_KEY, [
        contexto.getHandler(),
        contexto.getClass(),
      ]) ?? {};

    const escrita = METODOS_DE_ESCRITA.has(requisicao.method);
    const manutencao = usuario.manutencao === true;

    if (!escrita && !manutencao && !config.incluirLeitura) {
      return proximo.handle();
    }

    const registrar = (statusHttp: number): void => {
      void this.auditoria.registrar({
        clinicaId: usuario.clinicaId,
        usuarioId: usuario.id,
        usuarioEmail: usuario.email,
        usuarioPapel: usuario.papel,
        acao: `${requisicao.method} ${rotaDaRequisicao(requisicao)}`,
        recurso: config.recurso ?? recursoDaRota(requisicao),
        recursoId: idDoRecurso(requisicao),
        statusHttp,
        manutencao,
        detalhes: detalhesDaRequisicao(requisicao),
        ip: requisicao.ip ?? null,
        userAgent: requisicao.get('user-agent') ?? null,
      });
    };

    return proximo
      .handle()
      .pipe(tap(() => registrar(http.getResponse<Response>().statusCode)));
  }
}

/** Rota com os parametros ainda como `:id`, para agrupar acoes iguais. */
export function rotaDaRequisicao(requisicao: {
  route?: { path?: string };
  path: string;
  baseUrl?: string;
}): string {
  const padrao = requisicao.route?.path;

  if (!padrao) {
    return requisicao.path;
  }

  return `${requisicao.baseUrl ?? ''}${padrao}`.replace(/\/$/, '') || padrao;
}

/** Primeiro trecho depois do prefixo `/api`: conversas, fila, agenda... */
export function recursoDaRota(requisicao: { path: string }): string {
  const partes = requisicao.path.split('/').filter(Boolean);
  const semPrefixo = partes[0] === 'api' ? partes.slice(1) : partes;

  return semPrefixo[0] ?? 'desconhecido';
}

export function idDoRecurso(requisicao: {
  params?: Record<string, unknown>;
}): string | null {
  const params = requisicao.params ?? {};

  for (const chave of ['id', 'clienteId', 'conversaId']) {
    const valor = params[chave];

    if (typeof valor === 'string') {
      return valor;
    }
  }

  return null;
}

/**
 * So os nomes dos campos enviados, nunca os valores. E o que responde "o que foi
 * alterado" sem transformar a trilha em copia do dado.
 */
export function detalhesDaRequisicao(requisicao: {
  body?: unknown;
  query?: Record<string, unknown>;
}): { campos?: string[]; filtros?: string[] } | undefined {
  const campos =
    requisicao.body && typeof requisicao.body === 'object'
      ? Object.keys(requisicao.body as Record<string, unknown>)
      : [];
  const filtros = Object.keys(requisicao.query ?? {});

  if (campos.length === 0 && filtros.length === 0) {
    return undefined;
  }

  return {
    ...(campos.length > 0 ? { campos } : {}),
    ...(filtros.length > 0 ? { filtros } : {}),
  };
}
