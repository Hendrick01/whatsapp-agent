import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PapelUsuario, Prisma } from '@prisma/client';
import { variantesDeTelefone } from '../cripto/busca';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { LgpdConfig } from '../config/configuration';
import { cortesDeRetencao } from '../lgpd/retencao';
import { PrismaService } from '../prisma/prisma.service';
import { PrismaEscopado } from '../prisma/tenant';
import {
  ClienteDaPlanilha,
  Leitura,
  lerClientes,
  lerHistorico,
  MensagemDaPlanilha,
  Ocorrencia,
} from './planilhas';
import {
  chaveDaMensagem,
  ClienteACompletar,
  ClienteExistente,
  DatasDoHistorico,
  existentePeloTelefone,
  planejarClientes,
  planejarHistorico,
  PlanoDeClientes,
  PlanoDoHistorico,
} from './plano';

/** Origem do cliente que veio de outra plataforma (o "Organico" do anuncio). */
export const ORIGEM_IMPORTADO = 'Importado';

/** Quantas ocorrencias o resumo carrega; o total vem a parte. */
export const OCORRENCIAS_NO_RESUMO = 200;

/** Linhas por ida ao banco, na leitura e na gravacao. */
const LOTE = 500;

/** Cliente de dentro da transacao interativa do Prisma. */
type Tx = Omit<
  PrismaEscopado,
  '$extends' | '$transaction' | '$connect' | '$disconnect' | '$on'
>;

/** Uma importacao grande cifra e grava milhares de linhas numa transacao. */
const TEMPO_MAXIMO_MS = 10 * 60 * 1000;

export interface ArquivosDaImportacao {
  /** Conteudo ja decodificado da planilha de clientes. */
  clientes?: string;
  /** Conteudo ja decodificado da planilha do historico de conversas. */
  historico?: string;
}

export interface AutorDaImportacao {
  id: string;
  email: string;
  papel: PapelUsuario;
}

export interface OpcoesDaImportacao {
  simular: boolean;
  /** De qual plataforma os dados vieram ("Kommo", "planilha do Excel"). */
  origem: string;
  /** Operador da plataforma; ausente quando roda pelo comando no servidor. */
  autor?: AutorDaImportacao;
  agora?: Date;
}

export interface OcorrenciaDaImportacao extends Ocorrencia {
  planilha: 'clientes' | 'historico';
  tipo: 'erro' | 'aviso' | 'fora do prazo';
}

export interface ResumoDaImportacao {
  origem: string;
  clientes: {
    /** Linhas da planilha de clientes (sem contar o cabecalho). */
    linhas: number;
    novos: number;
    completados: number;
    semMudanca: number;
    foraDoPrazo: number;
    comErro: number;
    comAviso: number;
    /** Novos que so aparecem no historico: entram so com o numero. */
    soNoHistorico: number;
  };
  historico: {
    /** Linhas da planilha do historico (sem contar o cabecalho). */
    linhas: number;
    importadas: number;
    jaImportadas: number;
    foraDoPrazo: number;
    comErro: number;
  };
  etiquetasNovas: string[];
  colunasIgnoradas: { clientes: string[]; historico: string[] };
  ocorrencias: OcorrenciaDaImportacao[];
  totalDeOcorrencias: number;
}

export interface ResultadoDaImportacao {
  /** `null` na simulacao, ou quando nao havia nada para gravar. */
  importacaoId: string | null;
  simulada: boolean;
  resumo: ResumoDaImportacao;
}

/** O que a importacao mudou num cliente que ja existia, para desfazer. */
export interface CompletadoNaImportacao {
  clienteId: string;
  campos: string[];
  tagIds: string[];
}

/** Uma importacao na lista da Plataforma. */
export interface ImportacaoDaEmpresa {
  id: string;
  origem: string;
  autorEmail: string | null;
  criadoEm: Date;
  concluidaEm: Date | null;
  desfeitaEm: Date | null;
  /** Os numeros da importacao (sem as ocorrencias, que nao ficam guardadas). */
  resumo: ResumoDaImportacao;
  /**
   * So a mais recente ainda de pe pode ser desfeita. Nulo nas outras; na
   * mais recente, diz se da e, se nao, por que.
   */
  desfazer: { pode: boolean; motivo: string | null } | null;
}

export interface ImportacaoDesfeita {
  clientesRemovidos: number;
  mensagensRemovidas: number;
  /** Ja existiam: voltaram a ter so o que tinham antes. */
  clientesRevertidos: number;
  /** Ja existiam e mudaram depois da importacao: ficam como estao. */
  clientesMantidos: number;
  etiquetasRemovidas: number;
}

/** Quantas importacoes a lista da Plataforma mostra. */
export const IMPORTACOES_NA_LISTA = 20;

function semPlanilha<T>(): Leitura<T> {
  return { itens: [], erros: [], avisos: [], colunasIgnoradas: [] };
}

const linhasDa = (leitura: Leitura<unknown>) =>
  leitura.itens.length + leitura.erros.filter((erro) => erro.linha > 1).length;

/**
 * Importacao de quem vem de outra plataforma (Lote 10, item 24 do comparativo).
 *
 * Le as planilhas, monta o plano (`plano.ts`) contra o que ja esta no banco e,
 * fora da simulacao, grava tudo numa transacao: ou a importacao entra inteira,
 * ou nao entra. Os campos pessoais passam pelo cliente escopado da empresa,
 * que cifra nome, e-mail, observacoes e o texto do historico como em
 * qualquer outro cadastro.
 *
 * O historico fica em `mensagens_importadas`, fora das mensagens de verdade:
 * nao entra em metrica, nem no uso e custo da Meta, e o painel o mostra como
 * "Antes da troca". Telefone que so aparece no historico vira cliente so com
 * o numero.
 *
 * O consentimento nao vem da outra plataforma: o aceite dado la foi para la.
 * Quem foi importado passa pelo bot no primeiro contato, que pede o aceite.
 */
@Injectable()
export class ImportacaoService {
  private readonly logger = new Logger(ImportacaoService.name);
  private readonly lgpd: LgpdConfig;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    config: ConfigService,
  ) {
    this.lgpd = config.getOrThrow<LgpdConfig>('lgpd');
  }

  async importar(
    empresaId: string,
    arquivos: ArquivosDaImportacao,
    opcoes: OpcoesDaImportacao,
  ): Promise<ResultadoDaImportacao> {
    const empresa = await this.prisma.clinica.findUnique({
      where: { id: empresaId },
      select: { id: true, fusoHorario: true },
    });

    if (!empresa) {
      throw new NotFoundException('Empresa não encontrada');
    }

    const temClientes = Boolean(arquivos.clientes?.trim());
    const temHistorico = Boolean(arquivos.historico?.trim());

    if (!temClientes && !temHistorico) {
      throw new BadRequestException(
        'Envie a planilha de clientes, a do histórico ou as duas',
      );
    }

    const origem = opcoes.origem.trim();
    if (!origem) {
      throw new BadRequestException('Diga de qual plataforma os dados vieram');
    }

    const agora = opcoes.agora ?? new Date();
    const comoLer = { fuso: empresa.fusoHorario, agora };
    const leituraDeClientes = temClientes
      ? lerClientes(arquivos.clientes ?? '', comoLer)
      : semPlanilha<ClienteDaPlanilha>();
    const leituraDoHistorico = temHistorico
      ? lerHistorico(arquivos.historico ?? '', comoLer)
      : semPlanilha<MensagemDaPlanilha>();
    const prisma = this.prisma.paraClinica(empresa.id);

    const [existentes, etiquetas] = await Promise.all([
      this.existentes(prisma, [
        ...leituraDeClientes.itens.map((item) => item.telefone),
        ...leituraDoHistorico.itens.map((mensagem) => mensagem.telefone),
      ]),
      prisma.tag.findMany({ select: { id: true, nome: true } }),
    ]);

    // Cada mensagem vai para o telefone do cliente a que pertence: o da
    // planilha de clientes, o do cadastro que ja existe, ou o primeiro com
    // que aparece no historico — com e sem o nono contam como um so.
    const telefoneDe = new Map<string, string>();
    const registrar = (telefone: string) => {
      for (const forma of variantesDeTelefone(telefone)) {
        if (!telefoneDe.has(forma)) telefoneDe.set(forma, telefone);
      }
    };
    leituraDeClientes.itens.forEach((item) => registrar(item.telefone));
    existentes.forEach((cliente) => registrar(cliente.telefone));

    const mensagens = leituraDoHistorico.itens.map((mensagem) => {
      if (!telefoneDe.has(mensagem.telefone)) registrar(mensagem.telefone);
      return {
        ...mensagem,
        telefone: telefoneDe.get(mensagem.telefone) ?? mensagem.telefone,
      };
    });

    const datas = new Map<string, DatasDoHistorico>();
    const primeiraLinha = new Map<string, number>();
    for (const mensagem of mensagens) {
      const atual = datas.get(mensagem.telefone);
      datas.set(mensagem.telefone, {
        primeira:
          atual && atual.primeira < mensagem.enviadaEm
            ? atual.primeira
            : mensagem.enviadaEm,
        ultima:
          atual && atual.ultima > mensagem.enviadaEm
            ? atual.ultima
            : mensagem.enviadaEm,
      });
      if (!primeiraLinha.has(mensagem.telefone)) {
        primeiraLinha.set(mensagem.telefone, mensagem.linha);
      }
    }

    const naPlanilhaDeClientes = new Set(
      leituraDeClientes.itens.map((item) => item.telefone),
    );
    const soNoHistorico: ClienteDaPlanilha[] = [...primeiraLinha]
      .filter(([telefone]) => !naPlanilhaDeClientes.has(telefone))
      .map(([telefone, linha]) => ({ linha, telefone, etiquetas: [] }));

    const plano = planejarClientes({
      itens: [...leituraDeClientes.itens, ...soNoHistorico],
      existentes,
      etiquetas: new Map(
        etiquetas.map((tag) => [tag.nome.toLocaleLowerCase('pt-BR'), tag.id]),
      ),
      historico: datas,
      corteDoLead: cortesDeRetencao(agora, {
        leadMeses: this.lgpd.retencaoLeadMeses,
        pacienteMeses: this.lgpd.retencaoPacienteMeses,
        recusaDias: this.lgpd.retencaoRecusaDias,
      }).lead,
      prazoDoLeadMeses: this.lgpd.retencaoLeadMeses,
      fuso: empresa.fusoHorario,
      agora,
    });

    const novos = new Set(plano.criar.map((novo) => novo.telefone));
    const dono = (telefone: string) =>
      existentePeloTelefone(existentes, telefone)?.id ??
      (novos.has(telefone) ? telefone : null);

    const planoDoHistorico = planejarHistorico({
      mensagens,
      dono,
      jaImportadas: await this.jaImportadas(
        prisma,
        new Set(
          mensagens
            .map((mensagem) => existentePeloTelefone(existentes, mensagem.telefone)?.id)
            .filter((id): id is string => id !== undefined),
        ),
      ),
    });

    const soDoHistorico = new Set(soNoHistorico.map((item) => item.telefone));
    const daPlanilha = (
      planilha: OcorrenciaDaImportacao['planilha'],
      tipo: OcorrenciaDaImportacao['tipo'],
    ) => (ocorrencia: Ocorrencia): OcorrenciaDaImportacao => ({
      planilha,
      tipo,
      linha: ocorrencia.linha,
      motivo: ocorrencia.motivo,
    });

    const ocorrencias: OcorrenciaDaImportacao[] = [
      ...leituraDeClientes.erros.map(daPlanilha('clientes', 'erro')),
      ...leituraDeClientes.avisos.map(daPlanilha('clientes', 'aviso')),
      ...plano.foraDoPrazo.map((fora) =>
        daPlanilha(
          soDoHistorico.has(fora.telefone) ? 'historico' : 'clientes',
          'fora do prazo',
        )(fora),
      ),
      ...leituraDoHistorico.erros.map(daPlanilha('historico', 'erro')),
    ].sort(
      (a, b) =>
        Number(a.planilha === 'historico') - Number(b.planilha === 'historico') ||
        a.linha - b.linha,
    );

    const contar = (telefones: Iterable<string>) =>
      [...telefones].filter((telefone) => !soDoHistorico.has(telefone)).length;

    const resumo: ResumoDaImportacao = {
      origem,
      clientes: {
        linhas: linhasDa(leituraDeClientes),
        novos: plano.criar.length,
        completados: plano.completar.length,
        semMudanca: plano.semMudanca,
        foraDoPrazo: contar(plano.foraDoPrazo.map((fora) => fora.telefone)),
        comErro: leituraDeClientes.erros.length,
        comAviso: new Set(leituraDeClientes.avisos.map((aviso) => aviso.linha))
          .size,
        soNoHistorico: plano.criar.filter((novo) =>
          soDoHistorico.has(novo.telefone),
        ).length,
      },
      historico: {
        linhas: linhasDa(leituraDoHistorico),
        importadas: planoDoHistorico.gravar.length,
        jaImportadas: planoDoHistorico.jaImportadas,
        foraDoPrazo: planoDoHistorico.foraDoPrazo,
        comErro: leituraDoHistorico.erros.length,
      },
      etiquetasNovas: plano.etiquetasNovas,
      colunasIgnoradas: {
        clientes: leituraDeClientes.colunasIgnoradas,
        historico: leituraDoHistorico.colunasIgnoradas,
      },
      ocorrencias: ocorrencias.slice(0, OCORRENCIAS_NO_RESUMO),
      totalDeOcorrencias: ocorrencias.length,
    };

    const nadaAGravar =
      plano.criar.length === 0 &&
      plano.completar.length === 0 &&
      planoDoHistorico.gravar.length === 0;

    if (opcoes.simular || nadaAGravar) {
      return { importacaoId: null, simulada: opcoes.simular, resumo };
    }

    const importacaoId = await this.gravar(prisma, empresa.id, {
      plano,
      planoDoHistorico,
      existentes,
      resumo,
      opcoes,
      agora,
    });

    await this.auditoria.registrar({
      clinicaId: empresa.id,
      usuarioId: opcoes.autor?.id ?? null,
      usuarioEmail: opcoes.autor?.email ?? null,
      usuarioPapel: opcoes.autor?.papel ?? null,
      acao: 'Importação de outra plataforma',
      recurso: 'importacao',
      recursoId: importacaoId,
      statusHttp: 201,
      detalhes: {
        origem,
        via: opcoes.autor ? 'plataforma' : 'comando',
        novos: resumo.clientes.novos,
        completados: resumo.clientes.completados,
        foraDoPrazo: resumo.clientes.foraDoPrazo,
        comErro: resumo.clientes.comErro,
        mensagens: resumo.historico.importadas,
      },
    });

    this.logger.log(
      `Importacao ${importacaoId} na empresa ${empresa.id}: ${resumo.clientes.novos} novo(s), ${resumo.clientes.completados} completado(s), ${resumo.historico.importadas} mensagem(ns)`,
    );

    return { importacaoId, simulada: false, resumo };
  }

  /** As importacoes da empresa, da mais nova para a mais antiga. */
  async listar(empresaId: string): Promise<ImportacaoDaEmpresa[]> {
    await this.empresa(empresaId);
    const prisma = this.prisma.paraClinica(empresaId);

    const importacoes = await prisma.importacao.findMany({
      orderBy: { criadoEm: 'desc' },
      take: IMPORTACOES_NA_LISTA,
      select: {
        id: true,
        origem: true,
        autorEmail: true,
        criadoEm: true,
        concluidaEm: true,
        desfeitaEm: true,
        resumo: true,
      },
    });
    const vigente = importacoes.find((importacao) => !importacao.desfeitaEm);
    const motivo = vigente ? await this.porQueNaoDesfaz(prisma, vigente) : null;

    return importacoes.map((importacao) => ({
      ...importacao,
      resumo: importacao.resumo as unknown as ResumoDaImportacao,
      desfazer:
        importacao === vigente ? { pode: motivo === null, motivo } : null,
    }));
  }

  /**
   * Desfaz a importacao mais recente da empresa, enquanto os clientes que ela
   * trouxe nao conversaram, agendaram nem foram mexidos por aqui.
   *
   * Tira os clientes criados (com o historico e as etiquetas deles), o
   * historico que ela pos em quem ja existia, os campos que ela preencheu e
   * as etiquetas que ela ligou, e as etiquetas que ela criou e ficaram sem
   * ninguem. Quem ja existia e mudou depois fica como esta: nao da para
   * saber o que foi a importacao e o que foi a equipe.
   */
  async desfazer(
    empresaId: string,
    importacaoId: string,
    autor: AutorDaImportacao,
  ): Promise<ImportacaoDesfeita> {
    await this.empresa(empresaId);
    const prisma = this.prisma.paraClinica(empresaId);

    const desfeita = await prisma.$transaction(
      async (tx) => {
        const importacao = await tx.importacao.findFirst({
          where: { id: importacaoId },
          select: {
            id: true,
            criadoEm: true,
            concluidaEm: true,
            desfeitaEm: true,
            completados: true,
            etiquetasCriadas: true,
          },
        });

        if (!importacao) {
          throw new NotFoundException('Importação não encontrada');
        }
        if (importacao.desfeitaEm) {
          throw new ConflictException('Essa importação já foi desfeita');
        }

        const motivo = await this.porQueNaoDesfaz(tx, importacao);
        if (motivo) throw new ConflictException(motivo);

        const concluidaEm = importacao.concluidaEm ?? importacao.criadoEm;
        const mensagens = await tx.mensagemImportada.deleteMany({
          where: { importacaoId },
        });
        // O filtro repete a regra: se alguem escreveu no meio do caminho, o
        // cadastro dele fica.
        const clientes = await tx.cliente.deleteMany({
          where: {
            importacaoId,
            conversas: { none: {} },
            agendamentos: { none: {} },
          },
        });

        let revertidos = 0;
        let mantidos = 0;

        for (const completado of importacao.completados as unknown as CompletadoNaImportacao[]) {
          const intocado = await tx.cliente.updateMany({
            where: {
              id: completado.clienteId,
              atualizadoEm: { lte: concluidaEm },
              anonimizadoEm: null,
            },
            data: Object.fromEntries(
              completado.campos.map((campo) => [campo, null]),
            ),
          });

          if (intocado.count === 0) {
            mantidos += 1;
            continue;
          }

          if (completado.tagIds.length > 0) {
            await tx.clienteTag.deleteMany({
              where: {
                clienteId: completado.clienteId,
                tagId: { in: completado.tagIds },
              },
            });
          }
          revertidos += 1;
        }

        const etiquetas =
          importacao.etiquetasCriadas.length > 0
            ? await tx.tag.deleteMany({
                where: {
                  id: { in: importacao.etiquetasCriadas },
                  clientes: { none: {} },
                },
              })
            : { count: 0 };

        await tx.importacao.update({
          where: { id: importacaoId },
          data: { desfeitaEm: new Date() },
        });

        return {
          clientesRemovidos: clientes.count,
          mensagensRemovidas: mensagens.count,
          clientesRevertidos: revertidos,
          clientesMantidos: mantidos,
          etiquetasRemovidas: etiquetas.count,
        };
      },
      { timeout: TEMPO_MAXIMO_MS, maxWait: 10_000 },
    );

    await this.auditoria.registrar({
      clinicaId: empresaId,
      usuarioId: autor.id,
      usuarioEmail: autor.email,
      usuarioPapel: autor.papel,
      acao: 'Importação desfeita',
      recurso: 'importacao',
      recursoId: importacaoId,
      statusHttp: 200,
      detalhes: { ...desfeita },
    });

    this.logger.log(
      `Importacao ${importacaoId} desfeita na empresa ${empresaId}: ${desfeita.clientesRemovidos} cliente(s) e ${desfeita.mensagensRemovidas} mensagem(ns) removidos`,
    );

    return desfeita;
  }

  private async empresa(empresaId: string): Promise<void> {
    const empresa = await this.prisma.clinica.findUnique({
      where: { id: empresaId },
      select: { id: true },
    });

    if (!empresa) {
      throw new NotFoundException('Empresa não encontrada');
    }
  }

  /** Nulo quando a importacao pode ser desfeita; senao, o motivo. */
  private async porQueNaoDesfaz(
    prisma: Tx,
    importacao: { id: string; criadoEm: Date; concluidaEm: Date | null },
  ): Promise<string | null> {
    const maisNova = await prisma.importacao.findFirst({
      where: { desfeitaEm: null, criadoEm: { gt: importacao.criadoEm } },
      select: { id: true },
    });

    if (maisNova) {
      return 'Desfaça antes a importação mais recente';
    }

    const usados = await prisma.cliente.count({
      where: {
        importacaoId: importacao.id,
        OR: [
          { conversas: { some: {} } },
          { agendamentos: { some: {} } },
          { atualizadoEm: { gt: importacao.concluidaEm ?? importacao.criadoEm } },
        ],
      },
    });

    if (usados > 0) {
      return usados === 1
        ? '1 cliente desta importação já conversou, agendou ou foi alterado por aqui'
        : `${usados} clientes desta importação já conversaram, agendaram ou foram alterados por aqui`;
    }

    return null;
  }

  /**
   * Clientes da empresa com algum dos telefones das planilhas, com e sem o
   * nono. Anonimizado nao entra: o telefone dele ja nao e o original.
   */
  private async existentes(
    prisma: PrismaEscopado,
    telefones: string[],
  ): Promise<Map<string, ClienteExistente>> {
    const formas = [...new Set(telefones.flatMap(variantesDeTelefone))];
    const existentes = new Map<string, ClienteExistente>();

    for (let inicio = 0; inicio < formas.length; inicio += LOTE * 2) {
      const clientes = await prisma.cliente.findMany({
        where: {
          telefone: { in: formas.slice(inicio, inicio + LOTE * 2) },
          anonimizadoEm: null,
        },
        select: {
          id: true,
          telefone: true,
          nome: true,
          email: true,
          cidade: true,
          observacoes: true,
          contatoAnteriorEm: true,
          tags: { select: { tagId: true } },
        },
      });

      for (const { tags, ...cliente } of clientes) {
        existentes.set(cliente.telefone, {
          ...cliente,
          tagIds: tags.map((tag) => tag.tagId),
        });
      }
    }

    return existentes;
  }

  /** O historico ja importado de quem aparece de novo, para nao duplicar. */
  private async jaImportadas(
    prisma: PrismaEscopado,
    clienteIds: Set<string>,
  ): Promise<Set<string>> {
    const ids = [...clienteIds];
    const chaves = new Set<string>();

    for (let inicio = 0; inicio < ids.length; inicio += LOTE) {
      const mensagens = await prisma.mensagemImportada.findMany({
        where: { clienteId: { in: ids.slice(inicio, inicio + LOTE) } },
        select: { clienteId: true, enviadaEm: true, doCliente: true, texto: true },
      });

      for (const mensagem of mensagens) {
        chaves.add(chaveDaMensagem(mensagem.clienteId, mensagem));
      }
    }

    return chaves;
  }

  private async gravar(
    prisma: PrismaEscopado,
    clinicaId: string,
    entrada: {
      plano: PlanoDeClientes;
      planoDoHistorico: PlanoDoHistorico;
      existentes: Map<string, ClienteExistente>;
      resumo: ResumoDaImportacao;
      opcoes: OpcoesDaImportacao;
      agora: Date;
    },
  ): Promise<string> {
    const { plano, planoDoHistorico, existentes, resumo, opcoes, agora } =
      entrada;

    return prisma.$transaction(
      async (tx) => {
        const importacao = await tx.importacao.create({
          data: {
            clinicaId,
            origem: resumo.origem,
            autorEmail: opcoes.autor?.email ?? null,
            // As ocorrencias citam o que veio na planilha (o telefone torto,
            // o e-mail invalido): ficam so na resposta, nunca no banco.
            resumo: { ...resumo, ocorrencias: [] } as unknown as Prisma.InputJsonValue,
            concluidaEm: agora,
          },
          select: { id: true },
        });

        const etiquetas = new Map(
          (await tx.tag.findMany({ select: { id: true, nome: true } })).map(
            (tag) => [tag.nome.toLocaleLowerCase('pt-BR'), tag.id],
          ),
        );
        const criadas =
          plano.etiquetasNovas.length > 0
            ? await tx.tag.createManyAndReturn({
                data: plano.etiquetasNovas.map((nome) => ({ clinicaId, nome })),
                select: { id: true, nome: true },
              })
            : [];

        for (const tag of criadas) {
          etiquetas.set(tag.nome.toLocaleLowerCase('pt-BR'), tag.id);
        }

        const idDaEtiqueta = (nome: string) =>
          etiquetas.get(nome.toLocaleLowerCase('pt-BR'));
        const ligacoes: Prisma.ClienteTagCreateManyInput[] = [];
        const idDoNovo = new Map<string, string>();

        for (let inicio = 0; inicio < plano.criar.length; inicio += LOTE) {
          const lote = plano.criar.slice(inicio, inicio + LOTE);
          const criados = await tx.cliente.createManyAndReturn({
            data: lote.map(
              ({ linha: _linha, etiquetas: _etiquetas, ...novo }) => ({
                ...novo,
                clinicaId,
                origem: ORIGEM_IMPORTADO,
                importacaoId: importacao.id,
              }),
            ),
            select: { id: true, telefone: true },
          });

          for (const criado of criados) {
            idDoNovo.set(criado.telefone, criado.id);
          }

          for (const novo of lote) {
            for (const nome of novo.etiquetas) {
              const tagId = idDaEtiqueta(nome);
              const clienteId = idDoNovo.get(novo.telefone);
              if (tagId && clienteId) {
                ligacoes.push({ clinicaId, clienteId, tagId });
              }
            }
          }
        }

        const completados: CompletadoNaImportacao[] = [];

        for (const cliente of plano.completar) {
          completados.push(
            await this.completar(tx, clinicaId, cliente, idDaEtiqueta, ligacoes),
          );
        }

        for (let inicio = 0; inicio < ligacoes.length; inicio += LOTE) {
          await tx.clienteTag.createMany({
            data: ligacoes.slice(inicio, inicio + LOTE),
            skipDuplicates: true,
          });
        }

        const mensagens: Prisma.MensagemImportadaCreateManyInput[] = [];

        for (const mensagem of planoDoHistorico.gravar) {
          const clienteId =
            existentePeloTelefone(existentes, mensagem.telefone)?.id ??
            idDoNovo.get(mensagem.telefone);

          if (!clienteId) continue;

          mensagens.push({
            clinicaId,
            clienteId,
            importacaoId: importacao.id,
            doCliente: mensagem.doCliente,
            autor: mensagem.autor ?? null,
            texto: mensagem.texto,
            enviadaEm: mensagem.enviadaEm,
          });
        }

        for (let inicio = 0; inicio < mensagens.length; inicio += LOTE * 2) {
          await tx.mensagemImportada.createMany({
            data: mensagens.slice(inicio, inicio + LOTE * 2),
          });
        }

        // Fecha depois de tudo: o desfazer compara o `atualizadoEm` de cada
        // cliente com este instante para saber se alguem mexeu nele depois.
        await tx.importacao.update({
          where: { id: importacao.id },
          data: {
            concluidaEm: new Date(),
            completados: completados as unknown as Prisma.InputJsonValue,
            etiquetasCriadas: criadas.map((tag) => tag.id),
          },
        });

        return importacao.id;
      },
      { timeout: TEMPO_MAXIMO_MS, maxWait: 10_000 },
    );
  }

  private async completar(
    tx: Tx,
    clinicaId: string,
    cliente: ClienteACompletar,
    idDaEtiqueta: (nome: string) => string | undefined,
    ligacoes: Prisma.ClienteTagCreateManyInput[],
  ): Promise<CompletadoNaImportacao> {
    const campos = Object.keys(cliente.dados);

    if (campos.length > 0) {
      await tx.cliente.update({
        where: { id: cliente.id },
        data: cliente.dados,
      });
    }

    const tagIds = cliente.etiquetas
      .map(idDaEtiqueta)
      .filter((id): id is string => id !== undefined);

    for (const tagId of tagIds) {
      ligacoes.push({ clinicaId, clienteId: cliente.id, tagId });
    }

    return { clienteId: cliente.id, campos, tagIds };
  }
}
