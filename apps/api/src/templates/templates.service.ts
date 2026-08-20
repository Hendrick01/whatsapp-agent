import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  CategoriaTemplate,
  Prisma,
  StatusAprovacaoMeta,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  PARAMETROS_DAS_AUTOMACOES,
  problemaNaNumeracao,
  quantidadeDeParametros,
  TEMPLATES_DAS_AUTOMACOES,
} from './placeholders';

export interface TemplateDoPainel {
  id: string;
  nome: string;
  metaTemplateName: string | null;
  categoria: CategoriaTemplate;
  status: StatusAprovacaoMeta;
  idioma: string;
  texto: string;
  /** Quantos valores o envio precisa mandar, derivado do texto. */
  parametros: number;
  /** Template chamado por uma automacao da ETP14: nome e formato travados. */
  usadoPorAutomacao: boolean;
  atualizadoEm: Date;
}

/**
 * Gestao dos templates da Meta (ETP2/ETP14), aberta na Fase 14.5.
 *
 * O buraco que este modulo fecha: ate aqui o status de aprovacao nascia
 * `PENDENTE` no seed e **nada no sistema mudava isso** — o unico lugar do
 * repositorio que escrevia o campo era um script de teste. Na pratica, as tres
 * automacoes pagas da ETP14 ficavam inertes ate alguem rodar SQL na mao.
 *
 * O que este modulo **nao** faz: falar com a Message Templates API da Meta. O
 * cadastro e a aprovacao seguem sendo feitos no painel da Meta (decisao da ETP2
 * de ir direto, sem BSP: mais trabalho de configuracao em troca de controle), e
 * aqui a clinica registra o resultado. Sincronizar automaticamente exigiria o
 * negocio ja verificado, que e processo externo e ainda nao aconteceu — fica
 * anotado para quando a integracao real existir.
 */
@Injectable()
export class TemplatesService {
  private readonly logger = new Logger(TemplatesService.name);

  constructor(private readonly prisma: PrismaService) {}

  async listar(clinicaId: string): Promise<TemplateDoPainel[]> {
    const templates = await this.prisma
      .paraClinica(clinicaId)
      .templateMensagem.findMany({ orderBy: { nome: 'asc' } });

    return templates.map(paraPainel);
  }

  async criar(
    clinicaId: string,
    dados: {
      nome: string;
      texto: string;
      categoria: CategoriaTemplate;
      metaTemplateName?: string;
      idioma?: string;
    },
  ): Promise<TemplateDoPainel> {
    const nome = dados.nome.trim();
    this.garantirTextoValido(nome, dados.texto);

    try {
      const template = await this.prisma
        .paraClinica(clinicaId)
        .templateMensagem.create({
          data: {
            clinicaId,
            nome,
            texto: dados.texto,
            categoria: dados.categoria,
            metaTemplateName: dados.metaTemplateName?.trim() || null,
            ...(dados.idioma ? { idioma: dados.idioma } : {}),
          },
        });

      this.logger.log(`Template ${nome} criado (clinica ${clinicaId})`);

      return paraPainel(template);
    } catch (erro) {
      if (
        erro instanceof Prisma.PrismaClientKnownRequestError &&
        erro.code === 'P2002'
      ) {
        throw new ConflictException(`Ja existe um template chamado "${nome}"`);
      }

      throw erro;
    }
  }

  async atualizar(
    clinicaId: string,
    id: string,
    dados: {
      texto?: string;
      metaTemplateName?: string;
      idioma?: string;
      status?: StatusAprovacaoMeta;
      categoria?: CategoriaTemplate;
    },
  ): Promise<TemplateDoPainel> {
    const atual = await this.buscar(clinicaId, id);

    if (dados.texto !== undefined) {
      this.garantirTextoValido(atual.nome, dados.texto);
    }

    const template = await this.prisma
      .paraClinica(clinicaId)
      .templateMensagem.update({
        where: { id },
        data: {
          ...(dados.texto !== undefined ? { texto: dados.texto } : {}),
          ...(dados.metaTemplateName !== undefined
            ? { metaTemplateName: dados.metaTemplateName.trim() || null }
            : {}),
          ...(dados.idioma !== undefined ? { idioma: dados.idioma } : {}),
          ...(dados.status !== undefined ? { status: dados.status } : {}),
          ...(dados.categoria !== undefined
            ? { categoria: dados.categoria }
            : {}),
        },
      });

    if (dados.status && dados.status !== atual.status) {
      this.logger.log(
        `Template ${atual.nome}: ${atual.status} -> ${dados.status}`,
      );
    }

    return paraPainel(template);
  }

  /**
   * Remocao existe para desfazer um template criado por engano. Os das
   * automacoes sao protegidos: apagar um deles desligaria a regra da ETP14 em
   * silencio, e a varredura seguinte so registraria "template nao aprovado".
   */
  async remover(clinicaId: string, id: string): Promise<void> {
    const template = await this.buscar(clinicaId, id);

    if (TEMPLATES_DAS_AUTOMACOES.includes(template.nome)) {
      throw new BadRequestException(
        `O template "${template.nome}" e usado por uma automacao da ETP14 e nao pode ser removido`,
      );
    }

    await this.prisma
      .paraClinica(clinicaId)
      .templateMensagem.delete({ where: { id } });

    this.logger.warn(`Template ${template.nome} removido (clinica ${clinicaId})`);
  }

  async buscar(clinicaId: string, id: string) {
    const template = await this.prisma
      .paraClinica(clinicaId)
      .templateMensagem.findUnique({ where: { id } });

    if (!template) {
      throw new NotFoundException('Template nao encontrado');
    }

    return template;
  }

  /**
   * Duas checagens antes de gravar, as duas para evitar erro que so apareceria
   * tarde: numeracao invalida a Meta recusa no cadastro (dias de ida e volta), e
   * quantidade errada em template de automacao so falharia na vespera da
   * consulta de alguem.
   */
  private garantirTextoValido(nome: string, texto: string): void {
    const problema = problemaNaNumeracao(texto);

    if (problema) {
      throw new BadRequestException(problema);
    }

    const esperado = PARAMETROS_DAS_AUTOMACOES[nome];
    const encontrado = quantidadeDeParametros(texto);

    if (esperado !== undefined && encontrado !== esperado) {
      throw new BadRequestException(
        `A automacao que usa "${nome}" manda ${esperado} valor(es), mas o texto tem ${encontrado} placeholder(s). ` +
          'Ajuste o texto ou a regra antes de salvar.',
      );
    }
  }
}

function paraPainel(template: {
  id: string;
  nome: string;
  metaTemplateName: string | null;
  categoria: CategoriaTemplate;
  status: StatusAprovacaoMeta;
  idioma: string;
  texto: string;
  atualizadoEm: Date;
}): TemplateDoPainel {
  return {
    id: template.id,
    nome: template.nome,
    metaTemplateName: template.metaTemplateName,
    categoria: template.categoria,
    status: template.status,
    idioma: template.idioma,
    texto: template.texto,
    parametros: quantidadeDeParametros(template.texto),
    usadoPorAutomacao: TEMPLATES_DAS_AUTOMACOES.includes(template.nome),
    atualizadoEm: template.atualizadoEm,
  };
}
