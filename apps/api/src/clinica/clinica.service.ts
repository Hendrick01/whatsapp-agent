import {
  BadRequestException,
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
import {
  ColunasDoControlador,
  ControladorDaEmpresa,
  contatoValido,
  controladorDa,
  documentoValido,
  normalizarDocumento,
} from './controlador';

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
  /** Quem responde pelos dados dos clientes (Lote 11). */
  controlador: ControladorDaEmpresa;
}

export interface SituacaoDaEmpresa {
  /** Lado a lado com a plataforma anterior desde quando (Lote 10); nulo = nao. */
  ladoALadoDesde: Date | null;
}

export interface AlteracaoDaClinica {
  nome?: string;
  fusoHorario?: string;
  horarioAtendimento?: unknown;
  feriados?: unknown;
  /** Parcial: so as chaves que mudam. */
  recursos?: unknown;
  razaoSocial?: string;
  documento?: string;
  encarregadoNome?: string;
  privacidadeContato?: string;
}

const CAMPOS_DO_CONTROLADOR = [
  'razaoSocial',
  'documento',
  'encarregadoNome',
  'privacidadeContato',
] as const;

/** Texto vazio (ou so espacos) apaga o campo. */
const ouNulo = (valor: string): string | null => valor.trim() || null;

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
 * **recursos sao da conta** (so ADMIN). Os ids da Meta aparecem aqui so para
 * leitura: desde o Lote 8 quem liga o WhatsApp e o operador da plataforma,
 * porque o `phone_number_id` decide de qual empresa o webhook acha que a
 * mensagem e.
 */
@Injectable()
export class ClinicaService {
  private readonly logger = new Logger(ClinicaService.name);

  constructor(private readonly prisma: PrismaService) {}

  async situacao(clinicaId: string): Promise<SituacaoDaEmpresa> {
    const clinica = await this.prisma.clinica.findUniqueOrThrow({
      where: { id: clinicaId },
      select: { ladoALadoDesde: true },
    });

    return { ladoALadoDesde: clinica.ladoALadoDesde };
  }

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
      controlador: controladorDa(clinica),
    };
  }

  async atualizar(
    autor: UsuarioAutenticado,
    dados: AlteracaoDaClinica,
  ): Promise<ConfiguracaoDaClinica> {
    // Os ids da Meta nao mudam aqui desde o Lote 8: quem liga o WhatsApp e o
    // operador da plataforma. Com o admin editando, uma empresa podia ligar o
    // numero de outra e passar a receber as mensagens dela.

    // Ligar uma peca muda o que a clinica paga e o que o paciente recebe: e
    // decisao de quem responde pela conta.
    if (dados.recursos !== undefined && autor.papel !== PapelUsuario.ADMIN) {
      throw new ForbiddenException(
        'Somente o administrador liga ou desliga recursos da empresa',
      );
    }

    // Quem responde pelos dados e decisao de quem responde pela empresa, como
    // os recursos (Lote 11).
    if (
      CAMPOS_DO_CONTROLADOR.some((campo) => dados[campo] !== undefined) &&
      autor.papel !== PapelUsuario.ADMIN
    ) {
      throw new ForbiddenException(
        'Somente o administrador muda quem responde pelos dados da empresa',
      );
    }

    const controlador: Partial<ColunasDoControlador> = {};

    if (dados.razaoSocial !== undefined) {
      controlador.razaoSocial = ouNulo(dados.razaoSocial);
    }

    if (dados.encarregadoNome !== undefined) {
      controlador.encarregadoNome = ouNulo(dados.encarregadoNome);
    }

    if (dados.documento !== undefined) {
      const documento = ouNulo(dados.documento);

      if (documento && !documentoValido(documento)) {
        throw new BadRequestException(
          'CPF ou CNPJ invalido: confira os digitos',
        );
      }

      controlador.documento = documento ? normalizarDocumento(documento) : null;
    }

    if (dados.privacidadeContato !== undefined) {
      const contato = ouNulo(dados.privacidadeContato);

      if (contato && !contatoValido(contato)) {
        throw new BadRequestException(
          'Contato para pedidos de dados: use um e-mail ou um telefone com DDD',
        );
      }

      controlador.privacidadeContato = contato;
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
        ...controlador,
      },
    });

    this.logger.log(
      `Configuracao da clinica ${clinica.nome} alterada por ${autor.email}`,
    );

    return this.configuracao(clinica.id);
  }
}
