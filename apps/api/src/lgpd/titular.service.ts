import { readFile, stat } from 'node:fs/promises';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  RemetenteMensagem,
  StatusAgendamento,
  StatusEntrega,
  TipoMensagem,
} from '@prisma/client';
import { configGuardada } from '../assistente/assistente';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { normalizarParaBusca, variantesDeTelefone } from '../cripto/busca';
import { CONSENTIMENTOS } from '../atendimento/triagem.mensagens';
import { controladorDa } from '../clinica/controlador';
import {
  IaConfig,
  LgpdConfig,
  PrivacidadeConfig,
  TranscricaoConfig,
} from '../config/configuration';
import { MidiaService } from '../midia/midia.service';
import { PrismaService } from '../prisma/prisma.service';
import { recursosDaClinica } from '../recursos/recursos';
import { declaracaoDoTitular } from './declaracao';
import { cabeNoZip, dataDoZip, EntradaDoZip, gerarZip } from './zip';

/** Quem pode ser o titular de um pedido, para a equipe confirmar (Lote 11). */
export interface ClienteDoPedido {
  id: string;
  nome: string | null;
  telefone: string;
  cadastradoEm: string;
  etapa: string;
}

export interface BuscaDeTitular {
  clientes: ClienteDoPedido[];
  /**
   * Busca por nome chegou ao limite de cadastros olhados: alguem mais antigo
   * pode ter ficado de fora, e o telefone acha.
   */
  buscaPorNomeLimitada: boolean;
}

/**
 * Quantos cadastros a busca por nome decifra, dos mais recentes. Maior que a
 * janela do painel (500): pedido de titular costuma ser de alguem antigo.
 */
export const CADASTROS_NA_BUSCA_POR_NOME = 5000;
const RESULTADOS_DA_BUSCA = 20;

/** O .zip da copia dos dados, pronto para ir na resposta. */
export interface PacoteDoTitular {
  nome: string;
  partes: AsyncGenerator<Buffer>;
}

/**
 * Quem escreveu a mensagem, sem o nome de quem e da equipe: o titular tem
 * direito aos dados dele, nao aos dos funcionarios da empresa.
 */
export type LadoDaMensagem = 'cliente' | 'bot' | 'equipe' | 'automacao';

export interface MensagemDoTitular {
  enviadaEm: string;
  de: LadoDaMensagem;
  tipo: TipoMensagem;
  texto: string | null;
  /** Texto do audio, quando a transcricao estava ligada. */
  transcricao: string | null;
  /** Caminho do arquivo dentro do .zip, quando ele ainda existe. */
  arquivo: string | null;
  /** So no que a empresa mandou: o que a Meta informou da entrega. */
  entrega: 'enviada' | 'entregue' | 'lida' | 'nao entregue' | null;
}

export interface ConversaDoTitular {
  iniciadaEm: string;
  encerradaEm: string | null;
  unidade: string | null;
  campanha: string | null;
  /** Titulo do anuncio por onde a conversa chegou, se veio de um. */
  anuncio: string | null;
  mensagens: MensagemDoTitular[];
}

export interface AgendamentoDoTitular {
  inicioEm: string;
  duracaoMinutos: number;
  situacao: string;
  profissional: string | null;
  procedimento: string | null;
  observacao: string | null;
  valor: string | null;
  lembreteEnviadoEm: string | null;
}

export interface MensagemAnteriorDoTitular {
  enviadaEm: string;
  de: 'cliente' | 'empresa';
  texto: string;
}

/** Quem trata os dados: a empresa decide, a plataforma opera (LGPD, art. 5). */
export interface ResponsaveisPelosDados {
  controlador: {
    nome: string;
    razaoSocial: string | null;
    documento: string | null;
    encarregado: string | null;
    contato: string | null;
  };
  operador: {
    nome: string | null;
    documento: string | null;
    encarregado: string | null;
    contato: string | null;
  };
}

/** Com quem os dados desta pessoa foram compartilhados (art. 18, VII). */
export interface Compartilhamento {
  com: string;
  para: string;
}

/** Por quanto tempo a empresa guarda (art. 9, II), e qual regra vale aqui. */
export interface GuardaDosDados {
  regra: 'lead' | 'paciente' | 'recusa';
  descricao: string;
  prazos: { leadMeses: number; pacienteMeses: number; recusaDias: number };
}

export interface DadosDoTitular {
  geradoEm: string;
  empresa: { nome: string; fusoHorario: string };
  responsaveis: ResponsaveisPelosDados;
  compartilhamento: Compartilhamento[];
  guarda: GuardaDosDados;
  cadastro: {
    nome: string | null;
    telefone: string;
    email: string | null;
    idade: number | null;
    cidade: string | null;
    assunto: string | null;
    observacoes: string | null;
    etapa: string;
    motivoDaPerda: string | null;
    retomarEm: string | null;
    origem: string;
    campanha: string | null;
    etiquetas: string[];
    cadastradoEm: string;
    alteradoEm: string;
  };
  consentimento: {
    aceitoEm: string | null;
    versao: number | null;
    /** O texto exato que a pessoa aceitou, na versao gravada no aceite. */
    texto: string | null;
    recusadoEm: string | null;
  };
  /** De onde vieram os dados que nao chegaram por esta conversa (Lote 10). */
  importacao: {
    plataforma: string;
    importadoEm: string;
    ultimoContatoLa: string | null;
  } | null;
  conversas: ConversaDoTitular[];
  agendamentos: AgendamentoDoTitular[];
  historicoAnterior: MensagemAnteriorDoTitular[];
}

/** Arquivo que vai para o .zip; o caminho no disco nao sai no JSON. */
export interface ArquivoDoTitular {
  noZip: string;
  caminho: string;
}

export interface ExportacaoDoTitular {
  dados: DadosDoTitular;
  arquivos: ArquivoDoTitular[];
}

const ETAPAS: Record<string, string> = {
  NOVO_LEAD: 'Novo contato',
  EM_ATENDIMENTO: 'Em atendimento',
  ORCAMENTO: 'Orçamento',
  AGENDADO: 'Agendado',
  CONCLUIDO: 'Concluído',
  FALTOU: 'Faltou',
  PERDIDO: 'Perdido',
};

const MOTIVOS_DA_PERDA: Record<string, string> = {
  PRECO: 'Preço',
  PAGAMENTO: 'Forma de pagamento',
  OUTRA_CLINICA: 'Escolheu outra empresa',
  PAROU_DE_RESPONDER: 'Parou de responder',
  DESISTIU: 'Desistiu',
  OUTRO: 'Outro',
};

const SITUACOES_DO_AGENDAMENTO: Record<string, string> = {
  AGENDADO: 'Agendado',
  CONFIRMADO: 'Confirmado',
  ATENDIDO: 'Atendido',
  FALTOU: 'Faltou',
  CANCELADO: 'Cancelado',
};

const ENTREGAS: Partial<Record<StatusEntrega, MensagemDoTitular['entrega']>> = {
  ENVIADA: 'enviada',
  ENTREGUE: 'entregue',
  LIDA: 'lida',
  FALHOU: 'nao entregue',
};

const LADOS: Record<RemetenteMensagem, LadoDaMensagem> = {
  CLIENTE: 'cliente',
  BOT: 'bot',
  ATENDENTE: 'equipe',
  SISTEMA: 'automacao',
};

const iso = (data: Date | null | undefined): string | null =>
  data ? data.toISOString() : null;

/** `aaaa-mm-dd` de uma coluna `@db.Date`, que o Prisma devolve a meia-noite UTC. */
const dia = (data: Date | null): string | null =>
  data ? data.toISOString().slice(0, 10) : null;

/**
 * Tudo o que a empresa guarda de uma pessoa, decifrado e em palavras, para
 * responder ao titular (LGPD, art. 18, II e V, e art. 19). A mesma montagem
 * serve a declaracao legivel e ao `dados.json` do .zip.
 *
 * Fica de fora, de proposito:
 * - o nome de quem e da equipe: a mensagem diz so "equipe" ou "bot";
 * - os registros internos do fluxo ("assumida por Fulano", "devolvida a
 *   fila"): sao da rotina da equipe, com nomes dela;
 * - as sugestoes do assistente que ninguem enviou: rascunho interno. As que
 *   foram enviadas ja estao nas mensagens;
 * - a trilha de auditoria, o custo de cada mensagem e os erros de envio.
 */
@Injectable()
export class TitularService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly midia: MidiaService,
    private readonly config: ConfigService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /**
   * Acha quem fez o pedido, para a equipe confirmar antes de entregar ou
   * apagar. Telefone (8 digitos ou mais, sem letras) vai ao banco pelos 8
   * ultimos digitos, que sao iguais com e sem o nono, e depois confere o que
   * foi digitado; nome e filtrado depois de decifrado, como no painel.
   * Cadastro ja anonimizado nao aparece: nao tem mais nome nem telefone.
   */
  async buscar(clinicaId: string, termo: string): Promise<BuscaDeTitular> {
    const texto = termo.trim();
    const digitos = texto.replace(/\D/g, '');
    const prisma = this.prisma.paraClinica(clinicaId);
    const campos = {
      id: true,
      nome: true,
      telefone: true,
      criadoEm: true,
      statusFunil: true,
    } as const;

    const paraPedido = (cliente: {
      id: string;
      nome: string | null;
      telefone: string;
      criadoEm: Date;
      statusFunil: string;
    }): ClienteDoPedido => ({
      id: cliente.id,
      nome: cliente.nome,
      telefone: cliente.telefone,
      cadastradoEm: cliente.criadoEm.toISOString(),
      etapa: ETAPAS[cliente.statusFunil] ?? cliente.statusFunil,
    });

    if (!/[a-z]/i.test(texto) && digitos.length >= 8) {
      const candidatos = await prisma.cliente.findMany({
        where: { anonimizadoEm: null, telefone: { endsWith: digitos.slice(-8) } },
        select: campos,
        orderBy: { atualizadoEm: 'desc' },
        take: 200,
      });

      return {
        clientes: candidatos
          .filter((cliente) =>
            variantesDeTelefone(cliente.telefone).some((forma) => forma.endsWith(digitos)),
          )
          .slice(0, RESULTADOS_DA_BUSCA)
          .map(paraPedido),
        buscaPorNomeLimitada: false,
      };
    }

    const alvo = normalizarParaBusca(texto);

    if (alvo.length < 3 || !/[a-z]/.test(alvo)) {
      throw new BadRequestException(
        'Digite ao menos 3 letras do nome ou o telefone com DDD',
      );
    }

    const cadastros = await prisma.cliente.findMany({
      where: { anonimizadoEm: null },
      select: campos,
      orderBy: { atualizadoEm: 'desc' },
      take: CADASTROS_NA_BUSCA_POR_NOME,
    });

    return {
      clientes: cadastros
        .filter((cliente) => cliente.nome && normalizarParaBusca(cliente.nome).includes(alvo))
        .slice(0, RESULTADOS_DA_BUSCA)
        .map(paraPedido),
      buscaPorNomeLimitada: cadastros.length === CADASTROS_NA_BUSCA_POR_NOME,
    };
  }

  /**
   * Copia dos dados a pedido do titular (art. 18, II e V, e art. 19): um .zip
   * com a declaracao legivel, o `dados.json` completo e os arquivos. Auditada
   * com o motivo antes de o download comecar, como a exclusao: entregar os
   * dados de alguem tambem precisa ter dono e data.
   */
  async pacote(
    clinicaId: string,
    clienteId: string,
    autor: { id: string; email: string },
    motivo: string,
    agora: Date = new Date(),
  ): Promise<PacoteDoTitular> {
    const { dados, arquivos } = await this.exportacao(clinicaId, clienteId, agora);

    const tamanhos = await Promise.all(
      arquivos.map((arquivo) =>
        stat(arquivo.caminho).then(
          (info) => info.size,
          () => 0,
        ),
      ),
    );
    const bytes = tamanhos.reduce((total, tamanho) => total + tamanho, 0);

    if (!cabeNoZip(arquivos.length + 2, bytes)) {
      throw new PayloadTooLargeException(
        'Os arquivos deste cliente passam de 4 GB: peca ao suporte para gerar a copia',
      );
    }

    await this.auditoria.registrar({
      clinicaId,
      usuarioId: autor.id,
      usuarioEmail: autor.email,
      acao: 'LGPD copia dos dados a pedido do titular',
      recurso: 'cliente',
      recursoId: clienteId,
      statusHttp: 200,
      detalhes: { motivo, arquivos: arquivos.length },
    });

    const entradas: EntradaDoZip[] = [
      { nome: 'declaracao.html', conteudo: Buffer.from(declaracaoDoTitular(dados), 'utf8') },
      { nome: 'dados.json', conteudo: Buffer.from(JSON.stringify(dados, null, 2), 'utf8') },
      ...arquivos.map((arquivo) => ({
        nome: arquivo.noZip,
        // Lido so na vez dele; se sumiu do disco nesse meio tempo, fica de fora.
        conteudo: () => readFile(arquivo.caminho).catch(() => null),
      })),
    ];
    const fuso = dados.empresa.fusoHorario;
    const dia = new Intl.DateTimeFormat('en-CA', { timeZone: fuso }).format(agora);

    return {
      nome: `dados-${dia}-${clienteId.slice(0, 8)}.zip`,
      partes: gerarZip(entradas, dataDoZip(agora, fuso)),
    };
  }

  async exportacao(
    clinicaId: string,
    clienteId: string,
    agora: Date = new Date(),
  ): Promise<ExportacaoDoTitular> {
    const prisma = this.prisma.paraClinica(clinicaId);

    const cliente = await prisma.cliente.findUnique({
      where: { id: clienteId },
      include: {
        campanha: { select: { nome: true } },
        tags: { select: { tag: { select: { nome: true } } } },
        importacao: { select: { origem: true, concluidaEm: true } },
      },
    });

    if (!cliente) {
      throw new NotFoundException('Cliente nao encontrado');
    }

    if (cliente.anonimizadoEm) {
      // Art. 18, par. 7: o que ja foi anonimizado nao e mais dado pessoal.
      throw new ConflictException(
        `Este cadastro foi anonimizado em ${cliente.anonimizadoEm
          .toISOString()
          .slice(0, 10)}: nao ha mais dados pessoais dele para exportar`,
      );
    }

    const [empresa, conversas, agendamentos, anteriores] = await Promise.all([
      this.prisma.clinica.findUniqueOrThrow({
        where: { id: clinicaId },
        select: {
          nome: true,
          fusoHorario: true,
          razaoSocial: true,
          documento: true,
          encarregadoNome: true,
          privacidadeContato: true,
          assistente: true,
          recursos: true,
        },
      }),
      prisma.conversa.findMany({
        where: { clienteId },
        orderBy: { criadoEm: 'asc' },
        include: {
          unidade: { select: { nome: true } },
          campanha: { select: { nome: true } },
          mensagens: {
            where: { statusEntrega: { not: StatusEntrega.INTERNA } },
            orderBy: { enviadaEm: 'asc' },
          },
        },
      }),
      prisma.agendamento.findMany({
        where: { clienteId },
        orderBy: { inicioEm: 'asc' },
        include: { dentista: { select: { nome: true } } },
      }),
      prisma.mensagemImportada.findMany({
        where: { clienteId },
        orderBy: { enviadaEm: 'asc' },
      }),
    ]);

    const arquivos: ArquivoDoTitular[] = [];
    const usados = new Set<string>();
    /** Proximo numero por dia e nome, para nao recontar do 2 a cada repeticao. */
    const proximo = new Map<string, number>();

    const arquivoDa = (mensagem: {
      id: string;
      arquivoUrl: string | null;
      arquivoNome: string | null;
      arquivoMime: string | null;
      enviadaEm: Date;
    }): string | null => {
      const caminho = this.midia.caminhoNoDisco(mensagem.arquivoUrl);

      if (!caminho) {
        return null;
      }

      const nome = this.midia.nomeDoArquivo(mensagem);
      // Dois "foto.jpg" no mesmo dia nao podem virar um so arquivo no .zip.
      const dia = mensagem.enviadaEm.toISOString().slice(0, 10);
      const chave = `${dia}-${nome}`;
      let n = proximo.get(chave) ?? 1;
      let noZip = n === 1 ? `arquivos/${chave}` : `arquivos/${dia}-${n}-${nome}`;
      while (usados.has(noZip)) {
        n += 1;
        noZip = `arquivos/${dia}-${n}-${nome}`;
      }
      proximo.set(chave, n + 1);
      usados.add(noZip);
      arquivos.push({ noZip, caminho });

      return noZip;
    };

    const versao = cliente.consentimentoVersao;
    const textoDoAceite =
      cliente.consentimentoEm && versao && CONSENTIMENTOS[versao]
        ? CONSENTIMENTOS[versao](empresa.nome)
        : null;

    // O assistente leu as conversas desta pessoa se deixou sugestao nelas.
    const sugestoes = await prisma.sugestaoDoAssistente.count({
      where: { conversa: { clienteId } },
    });
    const transcritos = conversas.some((conversa) =>
      conversa.mensagens.some((mensagem) => mensagem.transcricao),
    );
    const atendido = agendamentos.some(
      (agendamento) => agendamento.status === StatusAgendamento.ATENDIDO,
    );

    const dados: DadosDoTitular = {
      geradoEm: agora.toISOString(),
      empresa: { nome: empresa.nome, fusoHorario: empresa.fusoHorario },
      responsaveis: this.responsaveis(empresa),
      compartilhamento: this.compartilhamento({
        assistenteLigado: configGuardada(empresa.assistente).modo !== 'DESLIGADO',
        assistenteUsado: sugestoes > 0,
        transcricaoLigada: recursosDaClinica(empresa.recursos).transcricaoDeAudio,
        transcricaoUsada: transcritos,
      }),
      guarda: this.guarda({
        recusou: !cliente.consentimentoEm && Boolean(cliente.consentimentoRecusadoEm),
        atendido,
      }),
      cadastro: {
        nome: cliente.nome,
        telefone: cliente.telefone,
        email: cliente.email,
        idade: cliente.idade,
        cidade: cliente.cidade,
        assunto: cliente.tratamento,
        observacoes: cliente.observacoes,
        etapa: ETAPAS[cliente.statusFunil] ?? cliente.statusFunil,
        motivoDaPerda: cliente.motivoPerda
          ? (MOTIVOS_DA_PERDA[cliente.motivoPerda] ?? cliente.motivoPerda)
          : null,
        retomarEm: dia(cliente.retomarEm),
        origem: cliente.origem,
        campanha: cliente.campanha?.nome ?? null,
        etiquetas: cliente.tags
          .map(({ tag }) => tag.nome)
          .sort((a, b) => a.localeCompare(b, 'pt-BR')),
        cadastradoEm: cliente.criadoEm.toISOString(),
        alteradoEm: cliente.atualizadoEm.toISOString(),
      },
      consentimento: {
        aceitoEm: iso(cliente.consentimentoEm),
        versao: cliente.consentimentoEm ? versao : null,
        texto: textoDoAceite,
        recusadoEm: iso(cliente.consentimentoRecusadoEm),
      },
      importacao: cliente.importacao
        ? {
            plataforma: cliente.importacao.origem,
            importadoEm: cliente.importacao.concluidaEm.toISOString(),
            ultimoContatoLa: iso(cliente.contatoAnteriorEm),
          }
        : null,
      conversas: conversas.map((conversa) => ({
        iniciadaEm: conversa.criadoEm.toISOString(),
        encerradaEm: iso(conversa.encerradaEm),
        unidade: conversa.unidade?.nome ?? null,
        campanha: conversa.campanha?.nome ?? null,
        anuncio: tituloDoAnuncio(conversa.referral),
        mensagens: conversa.mensagens.map((mensagem) => ({
          enviadaEm: mensagem.enviadaEm.toISOString(),
          de: LADOS[mensagem.remetente],
          tipo: mensagem.tipo,
          texto: mensagem.texto,
          transcricao: mensagem.transcricao,
          arquivo: arquivoDa(mensagem),
          entrega:
            mensagem.remetente === RemetenteMensagem.CLIENTE
              ? null
              : (ENTREGAS[mensagem.statusEntrega] ?? null),
        })),
      })),
      agendamentos: agendamentos.map((agendamento) => ({
        inicioEm: agendamento.inicioEm.toISOString(),
        duracaoMinutos: agendamento.duracaoMinutos,
        situacao:
          SITUACOES_DO_AGENDAMENTO[agendamento.status] ?? agendamento.status,
        // O profissional e parte do atendimento da pessoa: o lembrete ja diz
        // com quem e a consulta.
        profissional: agendamento.dentista?.nome ?? null,
        procedimento: agendamento.procedimento,
        observacao: agendamento.observacao,
        valor: agendamento.valor?.toFixed(2) ?? null,
        lembreteEnviadoEm: iso(agendamento.lembreteEnviadoEm),
      })),
      // O autor de la e um funcionario da outra plataforma: fica so o lado.
      historicoAnterior: anteriores.map((mensagem) => ({
        enviadaEm: mensagem.enviadaEm.toISOString(),
        de: mensagem.doCliente ? 'cliente' : 'empresa',
        texto: mensagem.texto,
      })),
    };

    return { dados, arquivos };
  }

  private responsaveis(empresa: {
    nome: string;
    razaoSocial: string | null;
    documento: string | null;
    encarregadoNome: string | null;
    privacidadeContato: string | null;
  }): ResponsaveisPelosDados {
    const controlador = controladorDa(empresa);
    const operador = this.config.getOrThrow<PrivacidadeConfig>('privacidade');
    const ou = (texto: string): string | null => texto.trim() || null;

    return {
      controlador: {
        nome: empresa.nome,
        razaoSocial: controlador.razaoSocial,
        documento: controlador.documento,
        encarregado: controlador.encarregadoNome,
        contato: controlador.contato,
      },
      operador: {
        nome: ou(operador.operador),
        documento: ou(operador.documento),
        encarregado: ou(operador.encarregado),
        contato: ou(operador.contato),
      },
    };
  }

  /**
   * So o que vale para esta pessoa: o servidor de IA entra se o assistente
   * leu as conversas dela ou esta ligado agora; o de transcricao, se algum
   * audio dela foi transcrito ou a transcricao esta ligada. Os dois so com o
   * servidor configurado, como na politica de privacidade publica.
   */
  private compartilhamento(uso: {
    assistenteLigado: boolean;
    assistenteUsado: boolean;
    transcricaoLigada: boolean;
    transcricaoUsada: boolean;
  }): Compartilhamento[] {
    const lista: Compartilhamento[] = [
      {
        com: 'Meta (WhatsApp)',
        para: 'levar as mensagens, fotos, áudios e documentos entre você e a empresa',
      },
      {
        com: 'Provedor do servidor onde o sistema roda',
        para: 'guardar os dados, sempre cifrados onde o texto da conversa aparece',
      },
    ];

    const ia = servidor(this.config.getOrThrow<IaConfig>('ia').url);

    if (ia && (uso.assistenteUsado || uso.assistenteLigado)) {
      lista.push({
        com: `Servidor de inteligência artificial (${ia})`,
        para:
          'ler as últimas mensagens da conversa e sugerir respostas à equipe, ou responder perguntas simples; nome e telefone não são enviados, e números e e-mails escritos na conversa são mascarados',
      });
    }

    const transcricao = servidor(
      this.config.getOrThrow<TranscricaoConfig>('transcricao').url,
    );

    if (transcricao && (uso.transcricaoUsada || uso.transcricaoLigada)) {
      lista.push({
        com: `Servidor de transcrição (${transcricao})`,
        para: 'converter os seus áudios em texto para a equipe ler',
      });
    }

    return lista;
  }

  private guarda(situacao: { recusou: boolean; atendido: boolean }): GuardaDosDados {
    const lgpd = this.config.getOrThrow<LgpdConfig>('lgpd');
    const prazos = {
      leadMeses: lgpd.retencaoLeadMeses,
      pacienteMeses: lgpd.retencaoPacienteMeses,
      recusaDias: lgpd.retencaoRecusaDias,
    };

    if (situacao.recusou) {
      return {
        regra: 'recusa',
        descricao: `Você não aceitou o pedido de consentimento: os seus dados são anonimizados ${prazos.recusaDias} dias depois da recusa.`,
        prazos,
      };
    }

    if (situacao.atendido) {
      return {
        regra: 'paciente',
        descricao: `Você já foi atendido pela empresa: os dados ficam até ${prazos.pacienteMeses} meses depois do último contato.`,
        prazos,
      };
    }

    return {
      regra: 'lead',
      descricao: `Você ainda não foi atendido: os dados ficam até ${prazos.leadMeses} meses depois do último contato.`,
      prazos,
    };
  }
}

/** So o nome do servidor de uma URL configurada; vazio quando nao ha. */
function servidor(url: string): string | null {
  if (!url) {
    return null;
  }

  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/** O titulo que a Meta manda no `referral` de quem chega por anuncio. */
export function tituloDoAnuncio(referral: unknown): string | null {
  if (!referral || typeof referral !== 'object') {
    return null;
  }

  const { headline, source_url: url } = referral as Record<string, unknown>;

  if (typeof headline === 'string' && headline.trim()) {
    return headline.trim().slice(0, 200);
  }

  return typeof url === 'string' && url.trim() ? url.trim().slice(0, 200) : null;
}
