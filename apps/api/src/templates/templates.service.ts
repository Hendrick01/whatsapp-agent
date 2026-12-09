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
import type { EventoTemplate } from '../whatsapp/payload';
import { avisoDeCategoria } from './cara-de-oferta';
import { MudancaDeTemplate, mudancaDoEvento } from './eventos-meta';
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
  /** Ultimo motivo que a Meta informou (rejeicao, pausa, reclassificacao). */
  metaMotivo: string | null;
  /** Quando a Meta mandou a ultima notificacao aplicada; null = so manual. */
  metaAtualizadoEm: Date | null;
  /** Quantos valores o envio precisa mandar, derivado do texto. */
  parametros: number;
  /** Template chamado por uma automacao da ETP14: nome e formato travados. */
  usadoPorAutomacao: boolean;
  /** Utilidade com cara de oferta, que a Meta pode cobrar como marketing (Lote 4). */
  avisoDeCategoria: string | null;
  atualizadoEm: Date;
}

export interface ResultadoEventoDaMeta {
  /** Templates da clinica que a notificacao alterou. */
  atualizados: number;
  /** O que a notificacao pedia; ausente quando ela nao muda nada. */
  mudanca?: MudancaDeTemplate;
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
 *
 * Desde o Lote 1 o caminho de volta existe: a notificacao de status e de
 * categoria que a Meta manda pelo webhook atualiza o cadastro sozinha
 * (`aplicarEventoDaMeta`). O registro manual continua valendo para corrigir.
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
          // Quem muda o status na mao assume o lugar da Meta: o motivo dela
          // descreveria um estado que deixou de valer.
          ...(dados.status !== undefined && dados.status !== atual.status
            ? { metaMotivo: null }
            : {}),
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

  /**
   * Aplica uma notificacao de template vinda do webhook (Lote 1).
   *
   * Ate aqui o status so mudava pelo painel, e a notificacao da Meta nem
   * chegava ao banco. Na pratica a clinica descobria uma pausa ou uma rejeicao
   * quando o lembrete do dia seguinte nao saia.
   *
   * O template e achado pelo nome registrado na Meta (`meta_template_name`) ou,
   * sem ele, pelo nome interno, que e o que o envio usa nesse caso. Uma
   * notificacao mais antiga que a ultima aplicada e ignorada: a Meta nao garante
   * a ordem, e um "pendente" atrasado nao pode desfazer uma aprovacao.
   */
  async aplicarEventoDaMeta(
    clinicaId: string,
    evento: EventoTemplate,
  ): Promise<ResultadoEventoDaMeta> {
    const mudanca = mudancaDoEvento(evento);
    const descricao = `${evento.nomeTemplate} (${evento.idioma ?? 'sem idioma'})`;

    if (!mudanca) {
      this.logger.log(
        `Template ${descricao}: ${evento.eventoMeta ?? evento.campo} da Meta registrado, sem mudanca no cadastro`,
      );
      return { atualizados: 0 };
    }

    const momento = new Date(evento.ocorridoEm);

    const { count } = await this.prisma
      .paraClinica(clinicaId)
      .templateMensagem.updateMany({
        where: {
          AND: [
            {
              OR: [
                { metaTemplateName: evento.nomeTemplate },
                { metaTemplateName: null, nome: evento.nomeTemplate },
              ],
            },
            ...(evento.idioma ? [{ idioma: evento.idioma }] : []),
            {
              OR: [
                { metaAtualizadoEm: null },
                { metaAtualizadoEm: { lte: momento } },
              ],
            },
          ],
        },
        data: {
          ...(mudanca.status ? { status: mudanca.status } : {}),
          ...(mudanca.categoria ? { categoria: mudanca.categoria } : {}),
          metaMotivo: mudanca.motivo,
          metaAtualizadoEm: momento,
        },
      });

    if (count === 0) {
      this.logger.warn(
        `Notificacao da Meta para o template ${descricao} nao alterou nada: ` +
          'nao ha template com esse nome nesta clinica, ou ja foi aplicada uma notificacao mais nova',
      );
    } else {
      this.logger.log(
        `Template ${descricao} atualizado pela Meta: ${mudanca.motivo ?? mudanca.status}`,
      );
    }

    return { atualizados: count, mudanca };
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
  metaMotivo: string | null;
  metaAtualizadoEm: Date | null;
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
    metaMotivo: template.metaMotivo,
    metaAtualizadoEm: template.metaAtualizadoEm,
    parametros: quantidadeDeParametros(template.texto),
    avisoDeCategoria: avisoDeCategoria(template.categoria, template.texto),
    usadoPorAutomacao: TEMPLATES_DAS_AUTOMACOES.includes(template.nome),
    atualizadoEm: template.atualizadoEm,
  };
}
