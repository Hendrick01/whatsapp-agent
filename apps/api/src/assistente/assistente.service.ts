import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  PapelUsuario,
  Prisma,
  RemetenteMensagem,
  StatusConversa,
  StatusEntrega,
  TipoMensagem,
} from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { RoteiroService } from '../roteiro/roteiro.service';
import { EnvioService } from '../whatsapp/envio.service';
import {
  AlteracaoDoAssistente,
  CONFIRMACOES,
  ConfigDoAssistente,
  configGuardada,
  decidir,
  FalaDaConversa,
  falasParaOModelo,
  instrucoes,
  LeituraDoModelo,
  lerResposta,
  ModoDoAssistente,
  NOMES_DAS_CONFIRMACOES,
  NOMES_DOS_TONS,
  PerfilDaSecretaria,
  problemaNaAlteracao,
  TONS,
} from './assistente';
import { escolherConhecimentos, ItemDeConhecimento } from './conhecimento';
import { ConhecimentosService } from './conhecimentos.service';
import { EnsinamentosService } from './ensinamentos.service';
import { ErroDoModelo, ModeloClient } from './modelo.client';

export interface PainelDoAssistente {
  modo: ModoDoAssistente;
  perfil: PerfilDaSecretaria;
  tons: { chave: string; rotulo: string }[];
  confirmacao: { por: string | null; em: string } | null;
  servidor: { configurado: boolean; modelo: string | null };
  podeMudarModo: boolean;
  confirmacoes: { chave: string; texto: string }[];
}

export interface SugestaoPublica {
  id: string;
  mensagemId: string;
  modo: string;
  texto: string;
  assunto: string | null;
  enviadaSozinha: boolean;
  motivo: string | null;
  usada: boolean;
  respondida: boolean;
  criadoEm: Date;
}

/** Lote 6: a pergunta de teste do painel, que não sai nem fica gravada. */
export const PERGUNTA_DE_TESTE_MAXIMA = 1000;

export interface ResultadoDoTeste {
  /** O que ela escreveria como sugestão. */
  resposta: string;
  /** Os itens da base que foram ao modelo junto com a pergunta. */
  conhecimentos: Pick<ItemDeConhecimento, 'id' | 'tipo' | 'titulo'>[];
  /** No modo sozinha: o texto que sairia, ou por que ficaria como sugestão. */
  sozinha: { sairia: true; texto: string } | { sairia: false; motivo: string };
  noFormato: boolean;
  duracaoMs: number;
}

interface Pensamento {
  leitura: LeituraDoModelo;
  /** O que foi ao modelo, na ordem numerada. */
  conhecimentos: ItemDeConhecimento[];
  /** A base ativa inteira, para as travas do modo sozinha. */
  base: ItemDeConhecimento[];
  duracaoMs: number;
}

export interface Comparacao {
  dias: number;
  resumo: {
    sugestoes: number;
    enviadasSozinha: number;
    respondidas: number;
    usadas: number;
  };
  itens: (SugestaoPublica & {
    perguntaDoPaciente: string | null;
    respostaDoAtendente: string | null;
    duracaoMs: number;
    /** Lote 6: a resposta da equipe já virou conhecimento. */
    conhecimentoId: string | null;
    /** Lote 6: o título do item que o modelo citou (e que saiu, se sozinha). */
    conhecimentoUsado: string | null;
  })[];
}

export type ResultadoDaSugestao =
  | { feita: false; motivo: string }
  | { feita: true; sugestaoId: string; enviadaSozinha: boolean };

/** Falas lidas do banco para montar o contexto: o modelo vê no máximo 10. */
const FALAS_LIDAS = 20;

const publica = (s: {
  id: string;
  mensagemId: string;
  modo: string;
  texto: string;
  assunto: string | null;
  enviadaSozinha: boolean;
  motivo: string | null;
  usada: boolean;
  respondidaEm: Date | null;
  criadoEm: Date;
}): SugestaoPublica => ({
  id: s.id,
  mensagemId: s.mensagemId,
  modo: s.modo,
  texto: s.texto,
  assunto: s.assunto,
  enviadaSozinha: s.enviadaSozinha,
  motivo: s.motivo,
  usada: s.usada,
  respondida: s.respondidaEm !== null,
  criadoEm: s.criadoEm,
});

/**
 * Assistente de IA (Lote 3, item 18). As regras de quando sai sozinha estão em
 * `assistente.ts`; aqui fica o caminho: ler a conversa, chamar o modelo,
 * guardar a sugestão e, só no modo SOZINHA e com todas as travas abertas,
 * enviar o texto do conhecimento liberado para isso (Lote 6).
 */
@Injectable()
export class AssistenteService {
  private readonly logger = new Logger(AssistenteService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly modelo: ModeloClient,
    private readonly roteiro: RoteiroService,
    private readonly envio: EnvioService,
    private readonly realtime: RealtimeGateway,
    private readonly conhecimentos: ConhecimentosService,
    private readonly ensinamentos: EnsinamentosService,
  ) {}

  async config(clinicaId: string): Promise<ConfigDoAssistente> {
    const clinica = await this.prisma.clinica.findUnique({
      where: { id: clinicaId },
      select: { assistente: true },
    });

    return configGuardada(clinica?.assistente);
  }

  /** Ligado na clínica e com modelo no servidor: só então vale enfileirar. */
  async ativo(clinicaId: string): Promise<boolean> {
    if (!this.modelo.configurado) return false;
    return (await this.config(clinicaId)).modo !== 'DESLIGADO';
  }

  async painel(autor: UsuarioAutenticado): Promise<PainelDoAssistente> {
    const config = await this.config(autor.clinicaId);

    let confirmacao: PainelDoAssistente['confirmacao'] = null;

    if (config.confirmacao) {
      const quem = await this.prisma
        .paraClinica(autor.clinicaId)
        .usuario.findUnique({
          where: { id: config.confirmacao.usuarioId },
          select: { nome: true },
        });
      confirmacao = { por: quem?.nome ?? null, em: config.confirmacao.em };
    }

    return {
      modo: config.modo,
      perfil: config.perfil,
      tons: NOMES_DOS_TONS.map((chave) => ({ chave, rotulo: TONS[chave] })),
      confirmacao,
      servidor: {
        configurado: this.modelo.configurado,
        modelo: this.modelo.descricao,
      },
      podeMudarModo: autor.papel === PapelUsuario.ADMIN,
      confirmacoes: NOMES_DAS_CONFIRMACOES.map((chave) => ({
        chave,
        texto: CONFIRMACOES[chave],
      })),
    };
  }

  /**
   * Modo é do administrador, como as chaves da clínica: liga leitura de
   * conversa por um modelo. O perfil, a supervisão também edita.
   */
  async alterar(
    autor: UsuarioAutenticado,
    alteracao: AlteracaoDoAssistente,
  ): Promise<PainelDoAssistente> {
    const atual = await this.config(autor.clinicaId);

    if (
      alteracao.modo !== undefined &&
      alteracao.modo !== atual.modo &&
      autor.papel !== PapelUsuario.ADMIN
    ) {
      throw new ForbiddenException(
        'Somente o administrador liga, desliga ou muda o modo do assistente',
      );
    }

    const problema = problemaNaAlteracao(alteracao, atual);

    if (problema) {
      throw new BadRequestException(problema);
    }

    const modo = (alteracao.modo as ModoDoAssistente | undefined) ?? atual.modo;

    const recebido = (alteracao.perfil ?? {}) as Partial<PerfilDaSecretaria>;
    const perfil: PerfilDaSecretaria = {
      ramo: recebido.ramo?.trim() ?? atual.perfil.ramo,
      tom: recebido.tom ?? atual.perfil.tom,
    };

    const confirmacao =
      atual.confirmacao ??
      (modo !== 'DESLIGADO'
        ? { usuarioId: autor.id, em: new Date().toISOString() }
        : null);

    const nova: ConfigDoAssistente = { modo, perfil, confirmacao };

    await this.prisma.clinica.update({
      where: { id: autor.clinicaId },
      data: { assistente: nova as unknown as Prisma.InputJsonValue },
    });

    return this.painel(autor);
  }

  /**
   * O job da fila. Devolve o que fez, para o log do worker; erro do modelo
   * sobe, e a fila tenta de novo uma vez.
   */
  async sugerir(
    clinicaId: string,
    conversaId: string,
    mensagemId: string,
  ): Promise<ResultadoDaSugestao> {
    const config = await this.config(clinicaId);

    if (config.modo === 'DESLIGADO' || !this.modelo.configurado) {
      return { feita: false, motivo: 'Assistente desligado' };
    }

    const prisma = this.prisma.paraClinica(clinicaId);
    const conversa = await prisma.conversa.findUnique({
      where: { id: conversaId },
      select: { status: true, atendenteId: true },
    });

    if (
      !conversa ||
      (conversa.status !== StatusConversa.AGUARDANDO &&
        conversa.status !== StatusConversa.EM_ATENDIMENTO)
    ) {
      return { feita: false, motivo: 'Conversa fora do atendimento' };
    }

    // Paciente que manda três mensagens seguidas gera uma sugestão só: a da
    // última. O job espera alguns segundos antes de rodar justamente para isso.
    const ultima = await prisma.mensagem.findFirst({
      where: { conversaId, remetente: RemetenteMensagem.CLIENTE },
      orderBy: { enviadaEm: 'desc' },
      select: { id: true, texto: true },
    });

    if (!ultima || ultima.id !== mensagemId) {
      return { feita: false, motivo: 'Chegou mensagem mais nova' };
    }

    if (
      await prisma.sugestaoDoAssistente.findUnique({
        where: { mensagemId },
        select: { id: true },
      })
    ) {
      return { feita: false, motivo: 'Sugestão já feita' };
    }

    const falas = await prisma.mensagem.findMany({
      where: { conversaId },
      orderBy: { enviadaEm: 'desc' },
      take: FALAS_LIDAS,
      select: {
        remetente: true,
        tipo: true,
        texto: true,
        statusEntrega: true,
      },
    });

    const { leitura, conhecimentos, base, duracaoMs } = await this.pensar(
      clinicaId,
      config,
      falas.reverse().map((fala) => ({
        remetente: fala.remetente,
        tipo: fala.tipo,
        texto: fala.texto,
        interna: fala.statusEntrega === StatusEntrega.INTERNA,
      })),
    );

    const sozinhasNasUltimas24h = await prisma.sugestaoDoAssistente.count({
      where: {
        conversaId,
        enviadaSozinha: true,
        criadoEm: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      },
    });

    const decisao = decidir({
      modo: config.modo,
      textoDoCliente: ultima.texto ?? '',
      leitura,
      usados: conhecimentos,
      base,
      conversaComAtendente: conversa.atendenteId !== null,
      sozinhasNasUltimas24h,
    });
    const citado = leitura.conhecimento
      ? (conhecimentos[leitura.conhecimento - 1] ?? null)
      : null;

    let sugestao;

    try {
      sugestao = await prisma.sugestaoDoAssistente.create({
        data: {
          clinicaId,
          conversaId,
          mensagemId,
          modo: config.modo,
          texto: leitura.resposta,
          conhecimentoUsadoId: citado?.id ?? null,
          motivo: decisao.tipo === 'sugerir' ? decisao.motivo : null,
          duracaoMs,
        },
      });
    } catch (erro) {
      // Dois jobs da mesma mensagem: a unique decide, e o segundo para aqui.
      if (
        erro instanceof Prisma.PrismaClientKnownRequestError &&
        erro.code === 'P2002'
      ) {
        return { feita: false, motivo: 'Sugestão já feita' };
      }
      throw erro;
    }

    let enviadaSozinha = false;

    if (decisao.tipo === 'enviar') {
      enviadaSozinha = await this.enviarSozinha(
        clinicaId,
        conversaId,
        sugestao.id,
        decisao.conhecimento.titulo,
        decisao.texto,
      );
    }

    this.realtime.broadcastParaClinica(clinicaId, 'assistente:sugestao', {
      conversaId,
      sugestaoId: sugestao.id,
      enviadaSozinha,
    });

    return { feita: true, sugestaoId: sugestao.id, enviadaSozinha };
  }

  /**
   * Última trava antes de sair: entre a leitura e agora alguém pode ter
   * assumido a conversa. Falha no envio fica registrada na sugestão, que
   * continua valendo como sugestão.
   */
  private async enviarSozinha(
    clinicaId: string,
    conversaId: string,
    sugestaoId: string,
    titulo: string,
    texto: string,
  ): Promise<boolean> {
    const prisma = this.prisma.paraClinica(clinicaId);
    const agora = await prisma.conversa.findUnique({
      where: { id: conversaId },
      select: { status: true, atendenteId: true },
    });

    if (
      agora?.status !== StatusConversa.AGUARDANDO ||
      agora.atendenteId !== null
    ) {
      await prisma.sugestaoDoAssistente.update({
        where: { id: sugestaoId },
        data: { motivo: 'Conversa com atendente' },
      });
      return false;
    }

    try {
      await this.envio.enviarTexto(clinicaId, conversaId, texto, {
        remetente: RemetenteMensagem.BOT,
      });
    } catch (erro) {
      const motivo = `Falha no envio: ${erro instanceof Error ? erro.message : String(erro)}`;
      this.logger.warn(`Assistente na conversa ${conversaId}: ${motivo}`);
      await prisma.sugestaoDoAssistente.update({
        where: { id: sugestaoId },
        data: { motivo: motivo.slice(0, 200) },
      });
      return false;
    }

    await prisma.sugestaoDoAssistente.update({
      where: { id: sugestaoId },
      data: { enviadaSozinha: true },
    });

    // A equipe precisa saber que aquela fala não foi de ninguém dela.
    await prisma.mensagem.create({
      data: {
        clinicaId,
        conversaId,
        remetente: RemetenteMensagem.SISTEMA,
        tipo: TipoMensagem.TEXTO,
        texto: `Secretária respondeu sozinha com o conhecimento "${titulo}", liberado para isso.`,
        statusEntrega: StatusEntrega.INTERNA,
      },
    });

    return true;
  }

  /** Sugestões da conversa, para o painel mostrar como nota. */
  async daConversa(
    autor: UsuarioAutenticado,
    conversaId: string,
  ): Promise<SugestaoPublica[]> {
    const sugestoes = await this.prisma
      .paraClinica(autor.clinicaId)
      .sugestaoDoAssistente.findMany({
        where: { conversaId },
        orderBy: { criadoEm: 'desc' },
        take: 20,
      });

    return sugestoes.reverse().map(publica);
  }

  /**
   * Guarda a primeira resposta do atendente depois da sugestão, para a tela
   * de comparação. Com `sugestaoId`, o atendente tocou "Usar esta resposta".
   * Nunca derruba o envio: o paciente já recebeu.
   */
  async registrarResposta(
    clinicaId: string,
    conversaId: string,
    texto: string,
    sugestaoId?: string,
  ): Promise<void> {
    try {
      const prisma = this.prisma.paraClinica(clinicaId);
      const escolhida = sugestaoId
        ? await prisma.sugestaoDoAssistente.findFirst({
            where: { id: sugestaoId, conversaId, respondidaEm: null },
            select: { id: true },
          })
        : null;
      const pendente =
        escolhida ??
        (await prisma.sugestaoDoAssistente.findFirst({
          where: { conversaId, respondidaEm: null, enviadaSozinha: false },
          orderBy: { criadoEm: 'desc' },
          select: { id: true },
        }));

      if (!pendente) return;

      await prisma.sugestaoDoAssistente.update({
        where: { id: pendente.id },
        data: {
          respostaDoAtendente: texto,
          respondidaEm: new Date(),
          usada: pendente.id === sugestaoId,
        },
      });
    } catch (erro) {
      this.logger.warn(
        `Resposta do atendente nao ligada a sugestao na conversa ${conversaId}: ${
          erro instanceof Error ? erro.message : String(erro)
        }`,
      );
    }
  }

  /** Sugestão ao lado do que a equipe respondeu, para decidir se sobe o degrau. */
  /**
   * O mesmo caminho da conversa de verdade, do contexto à leitura do modelo,
   * com as falas em ordem (a mais antiga primeiro).
   */
  private async pensar(
    clinicaId: string,
    config: ConfigDoAssistente,
    falas: FalaDaConversa[],
  ): Promise<Pensamento> {
    const [clinica, roteiro, base, ensinamentos] = await Promise.all([
      this.prisma.clinica.findUniqueOrThrow({
        where: { id: clinicaId },
        select: { nome: true },
      }),
      this.roteiro.doBot(clinicaId),
      this.conhecimentos.ativos(clinicaId),
      this.ensinamentos.ativos(clinicaId),
    ]);

    // Lote 6: o que a base sabe sobre o que o cliente acabou de perguntar.
    // As duas últimas falas dele, para "e no cartão?" depois de "quanto custa".
    const doCliente = falas
      .filter((fala) => fala.remetente === RemetenteMensagem.CLIENTE)
      .slice(-2)
      .map((fala) => fala.texto ?? '')
      .join(' ');
    const conhecimentos = escolherConhecimentos(doCliente, base).map(
      ({ item }) => item,
    );

    const inicio = Date.now();
    const conteudo = await this.modelo.conversar([
      {
        role: 'system',
        content: instrucoes({
          empresa: clinica.nome,
          perfil: config.perfil,
          servicos: roteiro.servicos.map((s) => s.titulo),
          conhecimentos,
          ensinamentos,
        }),
      },
      ...falasParaOModelo(falas),
    ]);

    return {
      leitura: lerResposta(conteudo),
      conhecimentos,
      base,
      duracaoMs: Date.now() - inicio,
    };
  }

  /**
   * Lote 6: testar a secretária pelo painel, antes de ligar. Vale em qualquer
   * modo, inclusive desligada; nada é enviado nem gravado. Diz também o que
   * aconteceria no modo sozinha, para ver as travas funcionando.
   */
  async testar(
    autor: UsuarioAutenticado,
    pergunta: string,
  ): Promise<ResultadoDoTeste> {
    const texto = pergunta.trim();

    if (!texto) throw new BadRequestException('Escreva uma pergunta');
    if (texto.length > PERGUNTA_DE_TESTE_MAXIMA) {
      throw new BadRequestException(
        `A pergunta passou de ${PERGUNTA_DE_TESTE_MAXIMA} caracteres`,
      );
    }
    if (!this.modelo.configurado) {
      throw new ServiceUnavailableException(
        'O servidor ainda não tem um modelo configurado',
      );
    }

    const config = await this.config(autor.clinicaId);

    let pensamento: Pensamento;
    try {
      pensamento = await this.pensar(autor.clinicaId, config, [
        { remetente: 'CLIENTE', tipo: 'TEXTO', texto, interna: false },
      ]);
    } catch (erro) {
      if (erro instanceof ErroDoModelo) {
        this.logger.warn(`Teste da secretária: ${erro.message}`);
        throw new ServiceUnavailableException(
          'O modelo não respondeu agora: tente de novo em instantes',
        );
      }
      throw erro;
    }

    const { leitura, conhecimentos, base, duracaoMs } = pensamento;
    const decisao = decidir({
      modo: 'SOZINHA',
      textoDoCliente: texto,
      leitura,
      usados: conhecimentos,
      base,
      conversaComAtendente: false,
      sozinhasNasUltimas24h: 0,
    });

    return {
      resposta: leitura.resposta,
      conhecimentos: conhecimentos.map(({ id, tipo, titulo }) => ({
        id,
        tipo,
        titulo,
      })),
      sozinha:
        decisao.tipo === 'enviar'
          ? { sairia: true, texto: decisao.texto }
          : {
              sairia: false,
              motivo: decisao.motivo ?? 'Ficaria como sugestão',
            },
      noFormato: leitura.noFormato,
      duracaoMs,
    };
  }

  async comparacao(autor: UsuarioAutenticado, dias = 30): Promise<Comparacao> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const desde = new Date(Date.now() - dias * 24 * 60 * 60 * 1000);
    const noPeriodo = { criadoEm: { gte: desde } };

    const [sugestoes, enviadasSozinha, respondidas, usadas, itens] =
      await Promise.all([
        prisma.sugestaoDoAssistente.count({ where: noPeriodo }),
        prisma.sugestaoDoAssistente.count({
          where: { ...noPeriodo, enviadaSozinha: true },
        }),
        prisma.sugestaoDoAssistente.count({
          where: { ...noPeriodo, respondidaEm: { not: null } },
        }),
        prisma.sugestaoDoAssistente.count({
          where: { ...noPeriodo, usada: true },
        }),
        prisma.sugestaoDoAssistente.findMany({
          where: noPeriodo,
          orderBy: { criadoEm: 'desc' },
          take: 30,
          include: {
            mensagem: { select: { texto: true } },
            conhecimento: { select: { id: true } },
            conhecimentoUsado: { select: { titulo: true } },
          },
        }),
      ]);

    return {
      dias,
      resumo: { sugestoes, enviadasSozinha, respondidas, usadas },
      itens: itens.map((item) => ({
        ...publica(item),
        perguntaDoPaciente: item.mensagem.texto,
        respostaDoAtendente: item.respostaDoAtendente,
        duracaoMs: item.duracaoMs,
        conhecimentoId: item.conhecimento?.id ?? null,
        conhecimentoUsado: item.conhecimentoUsado?.titulo ?? null,
      })),
    };
  }
}
