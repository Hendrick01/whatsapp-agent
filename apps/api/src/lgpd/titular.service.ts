import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  RemetenteMensagem,
  StatusEntrega,
  TipoMensagem,
} from '@prisma/client';
import { CONSENTIMENTOS } from '../atendimento/triagem.mensagens';
import { MidiaService } from '../midia/midia.service';
import { PrismaService } from '../prisma/prisma.service';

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

export interface DadosDoTitular {
  geradoEm: string;
  empresa: { nome: string; fusoHorario: string };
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
  ) {}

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
        select: { nome: true, fusoHorario: true },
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
      let noZip = `arquivos/${mensagem.enviadaEm.toISOString().slice(0, 10)}-${nome}`;
      for (let n = 2; usados.has(noZip); n += 1) {
        noZip = `arquivos/${mensagem.enviadaEm.toISOString().slice(0, 10)}-${n}-${nome}`;
      }
      usados.add(noZip);
      arquivos.push({ noZip, caminho });

      return noZip;
    };

    const versao = cliente.consentimentoVersao;
    const textoDoAceite =
      cliente.consentimentoEm && versao && CONSENTIMENTOS[versao]
        ? CONSENTIMENTOS[versao](empresa.nome)
        : null;

    const dados: DadosDoTitular = {
      geradoEm: agora.toISOString(),
      empresa,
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
