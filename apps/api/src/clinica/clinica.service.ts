import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { PapelUsuario, Prisma } from '@prisma/client';
import {
  FUSO_PADRAO,
  fusoValido,
  HorarioAtendimento,
  horarioDaClinica,
  HORARIO_PADRAO,
  problemaNoHorario,
} from '../atendimento/horario';
import {
  diaLocal,
  FeriadosDaClinica,
  feriadosDaClinica,
  problemaNosFeriados,
  proximosFeriados,
} from '../atendimento/feriados';
import {
  problemaNosRecursos,
  RecursosDaClinica,
  recursosDaClinica,
} from '../recursos/recursos';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';

export interface ConfiguracaoDaClinica {
  id: string;
  nome: string;
  fusoHorario: string;
  horarioAtendimento: HorarioAtendimento;
  /** `true` quando o horario acima e o padrao, e nao algo que alguem configurou. */
  horarioPadrao: boolean;
  /** Feriados em que o bot trata a clinica como fechada (Lote 1). */
  feriados: FeriadosDaClinica;
  /** Proximos dias fechados por feriado, para a tela conferir as regras. */
  proximosFeriados: Array<{ data: string; nome: string }>;
  /** Chaves liga/desliga da clinica (Lote 2), ja com os padroes aplicados. */
  recursos: RecursosDaClinica;
  metaPhoneNumberId: string | null;
  metaWabaId: string | null;
}

export interface AlteracaoDaClinica {
  nome?: string;
  fusoHorario?: string;
  horarioAtendimento?: unknown;
  feriados?: unknown;
  /** Parcial: so as chaves que mudam. */
  recursos?: unknown;
  metaPhoneNumberId?: string | null;
  metaWabaId?: string | null;
}

/**
 * Configuracao da clinica (Fase 14.5).
 *
 * O buraco que este modulo fecha: `horario_atendimento`, `fuso_horario` e os
 * ids da Meta so existiam via seed ou SQL. Mudar o expediente — coisa que a
 * recepcao faz sozinha em qualquer sistema — exigia um desenvolvedor, e o
 * horario manda direto no comportamento do bot (ETP11).
 *
 * Feriados (Lote 1) entram junto com o horario: tambem sao expediente.
 *
 * Divisao de permissao: **horario e fuso sao operacao** (ADMIN ou SUPERVISOR),
 * **os ids da Meta sao integracao** (so ADMIN). Trocar o `phone_number_id` e o
 * que decide de qual clinica o webhook acha que a mensagem e — nao e o tipo de
 * campo que se mexe para ajustar o expediente.
 */
@Injectable()
export class ClinicaService {
  private readonly logger = new Logger(ClinicaService.name);

  constructor(private readonly prisma: PrismaService) {}

  async configuracao(
    clinicaId: string,
    agora: Date = new Date(),
  ): Promise<ConfiguracaoDaClinica> {
    const clinica = await this.prisma.clinica.findUniqueOrThrow({
      where: { id: clinicaId },
    });
    const feriados = feriadosDaClinica(clinica.feriados);

    // `horarioDaClinica` cai no padrao quando nao ha nada configurado; a tela
    // precisa saber a diferenca para nao apresentar o padrao como escolha da
    // clinica.
    const configurado = problemaNoHorario(clinica.horarioAtendimento) === null;

    return {
      id: clinica.id,
      nome: clinica.nome,
      fusoHorario: clinica.fusoHorario,
      horarioAtendimento: configurado
        ? horarioDaClinica(clinica.horarioAtendimento)
        : HORARIO_PADRAO,
      horarioPadrao: !configurado,
      feriados,
      proximosFeriados: proximosFeriados(
        diaLocal(agora, clinica.fusoHorario),
        feriados,
      ),
      recursos: recursosDaClinica(clinica.recursos),
      metaPhoneNumberId: clinica.metaPhoneNumberId,
      metaWabaId: clinica.metaWabaId,
    };
  }

  async atualizar(
    autor: UsuarioAutenticado,
    dados: AlteracaoDaClinica,
  ): Promise<ConfiguracaoDaClinica> {
    const mexeNaMeta =
      dados.metaPhoneNumberId !== undefined || dados.metaWabaId !== undefined;

    if (mexeNaMeta && autor.papel !== PapelUsuario.ADMIN) {
      throw new ForbiddenException(
        'Somente o administrador altera os dados da integracao com a Meta',
      );
    }

    // Ligar uma peca muda o que a clinica paga e o que o paciente recebe: e
    // decisao de quem responde pela conta, como os ids da Meta.
    if (dados.recursos !== undefined && autor.papel !== PapelUsuario.ADMIN) {
      throw new ForbiddenException(
        'Somente o administrador liga ou desliga recursos da empresa',
      );
    }

    let recursos: RecursosDaClinica | undefined;

    if (dados.recursos !== undefined) {
      const problema = problemaNosRecursos(dados.recursos);

      if (problema) {
        throw new BadRequestException(problema);
      }

      // Parcial: o que nao veio fica como estava.
      const atual = await this.prisma.clinica.findUniqueOrThrow({
        where: { id: autor.clinicaId },
        select: { recursos: true },
      });

      recursos = {
        ...recursosDaClinica(atual.recursos),
        ...(dados.recursos as Partial<RecursosDaClinica>),
      };
    }

    if (dados.fusoHorario !== undefined && !fusoValido(dados.fusoHorario)) {
      throw new BadRequestException(
        `Fuso horario desconhecido: "${dados.fusoHorario}" (ex.: ${FUSO_PADRAO})`,
      );
    }

    if (dados.horarioAtendimento !== undefined) {
      const problema = problemaNoHorario(dados.horarioAtendimento);

      if (problema) {
        throw new BadRequestException(problema);
      }
    }

    if (dados.feriados !== undefined) {
      const problema = problemaNosFeriados(dados.feriados);

      if (problema) {
        throw new BadRequestException(problema);
      }
    }

    try {
      const clinica = await this.prisma.clinica.update({
        where: { id: autor.clinicaId },
        data: {
          ...(dados.nome !== undefined ? { nome: dados.nome.trim() } : {}),
          ...(dados.fusoHorario !== undefined
            ? { fusoHorario: dados.fusoHorario }
            : {}),
          ...(dados.horarioAtendimento !== undefined
            ? {
                horarioAtendimento:
                  dados.horarioAtendimento as Prisma.InputJsonValue,
              }
            : {}),
          ...(dados.feriados !== undefined
            ? {
                // Normalizado: so os campos conhecidos vao para o banco.
                feriados: feriadosDaClinica(
                  dados.feriados,
                ) as unknown as Prisma.InputJsonValue,
              }
            : {}),
          ...(recursos !== undefined
            ? { recursos: recursos as unknown as Prisma.InputJsonValue }
            : {}),
          ...(dados.metaPhoneNumberId !== undefined
            ? { metaPhoneNumberId: dados.metaPhoneNumberId?.trim() || null }
            : {}),
          ...(dados.metaWabaId !== undefined
            ? { metaWabaId: dados.metaWabaId?.trim() || null }
            : {}),
        },
      });

      this.logger.log(
        `Configuracao da clinica ${clinica.nome} alterada por ${autor.email}`,
      );

      return this.configuracao(clinica.id);
    } catch (erro) {
      if (
        erro instanceof Prisma.PrismaClientKnownRequestError &&
        erro.code === 'P2002'
      ) {
        // `meta_phone_number_id` e unico global: dois tenants nunca dividem o
        // mesmo numero, senao o webhook nao saberia de quem e a mensagem.
        throw new ConflictException(
          'Esse numero da Meta ja esta vinculado a outra empresa',
        );
      }

      throw erro;
    }
  }
}
