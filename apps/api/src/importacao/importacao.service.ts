import {
  BadRequestException,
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
import { lerClientes, Ocorrencia } from './planilhas';
import {
  ClienteACompletar,
  ClienteExistente,
  PlanoDeClientes,
  planejarClientes,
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
  planilha: 'clientes';
  tipo: 'erro' | 'aviso' | 'fora do prazo';
}

export interface ResumoDaImportacao {
  origem: string;
  clientes: {
    /** Linhas com telefone ou com erro (sem contar o cabecalho). */
    linhas: number;
    novos: number;
    completados: number;
    semMudanca: number;
    foraDoPrazo: number;
    comErro: number;
    comAviso: number;
  };
  etiquetasNovas: string[];
  colunasIgnoradas: { clientes: string[] };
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

/**
 * Importacao de quem vem de outra plataforma (Lote 10, item 24 do comparativo).
 *
 * Le a planilha, monta o plano (`plano.ts`) contra o que ja esta no banco e,
 * fora da simulacao, grava tudo numa transacao: ou a importacao entra inteira,
 * ou nao entra. Os campos pessoais passam pelo cliente escopado da empresa,
 * que cifra nome, e-mail e observacoes como em qualquer outro cadastro.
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

    if (!arquivos.clientes?.trim()) {
      throw new BadRequestException('Envie a planilha de clientes');
    }

    const origem = opcoes.origem.trim();
    if (!origem) {
      throw new BadRequestException('Diga de qual plataforma os dados vieram');
    }

    const agora = opcoes.agora ?? new Date();
    const leitura = lerClientes(arquivos.clientes, {
      fuso: empresa.fusoHorario,
      agora,
    });
    const prisma = this.prisma.paraClinica(empresa.id);

    const [existentes, etiquetas] = await Promise.all([
      this.existentes(
        prisma,
        leitura.itens.map((item) => item.telefone),
      ),
      prisma.tag.findMany({ select: { id: true, nome: true } }),
    ]);

    const plano = planejarClientes({
      itens: leitura.itens,
      existentes,
      etiquetas: new Map(
        etiquetas.map((tag) => [tag.nome.toLocaleLowerCase('pt-BR'), tag.id]),
      ),
      corteDoLead: cortesDeRetencao(agora, {
        leadMeses: this.lgpd.retencaoLeadMeses,
        pacienteMeses: this.lgpd.retencaoPacienteMeses,
        recusaDias: this.lgpd.retencaoRecusaDias,
      }).lead,
      prazoDoLeadMeses: this.lgpd.retencaoLeadMeses,
      fuso: empresa.fusoHorario,
      agora,
    });

    const ocorrencias: OcorrenciaDaImportacao[] = [
      ...leitura.erros.map((o) => ({ ...o, planilha: 'clientes' as const, tipo: 'erro' as const })),
      ...plano.foraDoPrazo.map((o) => ({
        ...o,
        planilha: 'clientes' as const,
        tipo: 'fora do prazo' as const,
      })),
      ...leitura.avisos.map((o) => ({ ...o, planilha: 'clientes' as const, tipo: 'aviso' as const })),
    ].sort((a, b) => a.linha - b.linha);

    const resumo: ResumoDaImportacao = {
      origem,
      clientes: {
        linhas: leitura.itens.length + leitura.erros.filter((e) => e.linha > 1).length,
        novos: plano.criar.length,
        completados: plano.completar.length,
        semMudanca: plano.semMudanca,
        foraDoPrazo: plano.foraDoPrazo.length,
        comErro: leitura.erros.length,
        comAviso: new Set(leitura.avisos.map((a) => a.linha)).size,
      },
      etiquetasNovas: plano.etiquetasNovas,
      colunasIgnoradas: { clientes: leitura.colunasIgnoradas },
      ocorrencias: ocorrencias.slice(0, OCORRENCIAS_NO_RESUMO),
      totalDeOcorrencias: ocorrencias.length,
    };

    const nadaAGravar =
      plano.criar.length === 0 && plano.completar.length === 0;

    if (opcoes.simular || nadaAGravar) {
      return { importacaoId: null, simulada: opcoes.simular, resumo };
    }

    const importacaoId = await this.gravar(
      prisma,
      empresa.id,
      plano,
      resumo,
      opcoes,
      agora,
    );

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
      },
    });

    this.logger.log(
      `Importacao ${importacaoId} na empresa ${empresa.id}: ${resumo.clientes.novos} novo(s), ${resumo.clientes.completados} completado(s)`,
    );

    return { importacaoId, simulada: false, resumo };
  }

  /**
   * Clientes da empresa com algum dos telefones da planilha, com e sem o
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

  private async gravar(
    prisma: PrismaEscopado,
    clinicaId: string,
    plano: PlanoDeClientes,
    resumo: ResumoDaImportacao,
    opcoes: OpcoesDaImportacao,
    agora: Date,
  ): Promise<string> {
    return prisma.$transaction(
      async (tx) => {
        const importacao = await tx.importacao.create({
          data: {
            clinicaId,
            origem: resumo.origem,
            autorEmail: opcoes.autor?.email ?? null,
            resumo: resumo as unknown as Prisma.InputJsonValue,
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

        for (let inicio = 0; inicio < plano.criar.length; inicio += LOTE) {
          const lote = plano.criar.slice(inicio, inicio + LOTE);
          const criados = await tx.cliente.createManyAndReturn({
            data: lote.map(({ linha: _linha, etiquetas: _etiquetas, ...novo }) => ({
              ...novo,
              clinicaId,
              origem: ORIGEM_IMPORTADO,
              importacaoId: importacao.id,
            })),
            select: { id: true, telefone: true },
          });
          const idPeloTelefone = new Map(criados.map((c) => [c.telefone, c.id]));

          for (const novo of lote) {
            for (const nome of novo.etiquetas) {
              const tagId = idDaEtiqueta(nome);
              const clienteId = idPeloTelefone.get(novo.telefone);
              if (tagId && clienteId) ligacoes.push({ clinicaId, clienteId, tagId });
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
