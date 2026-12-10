import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import {
  EtapaBot,
  PapelUsuario,
  RemetenteMensagem,
  StatusAprovacaoMeta,
  StatusConversa,
  StatusEntrega,
  StatusFunil,
  TipoMensagem,
} from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { nomeParaDownload, normalizarMime } from '../midia/armazenamento';
import {
  ArquivoDoUpload,
  conteudoConfere,
  LEGENDA_MAXIMA,
  nomeDoUpload,
  regraDeEnvio,
} from '../midia/envio-de-midia';
import { MidiaService } from '../midia/midia.service';
import { PrismaService } from '../prisma/prisma.service';
import { combinaComBusca, JANELA_DE_BUSCA } from '../cripto/busca';
import { PrismaEscopado } from '../prisma/tenant';
import { AssistenteService } from '../assistente/assistente.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { UnidadesService } from '../unidades/unidades.service';
import { RecursosService } from '../recursos/recursos.service';
import { assinar } from './assinatura';
import {
  preencher,
  quantidadeDeParametros,
} from '../templates/placeholders';
import { TemplatesService } from '../templates/templates.service';
import { VERSAO_DO_CONSENTIMENTO } from '../atendimento/triagem.mensagens';
import {
  EnvioService,
  ForaDaJanelaDe24hError,
} from '../whatsapp/envio.service';

/** Quantas mensagens o painel carrega por vez (ETP6). */
export const PAGINA_DE_MENSAGENS = 50;

export interface ResumoDeConversa {
  conversaId: string;
  clienteId: string;
  nome: string | null;
  telefone: string;
  status: StatusConversa;
  etapaBot: EtapaBot;
  atendenteId: string | null;
  atendenteSugeridoId: string | null;
  naoLidas: number;
  ultimaMensagemEm: Date | null;
  ultimaMensagem: string | null;
  origem: string;
  /** Nome da unidade (Lote 5); nulo em clinica de uma so ou sem escolha. */
  unidade: string | null;
}

export interface MensagemDoPainel {
  id: string;
  remetente: RemetenteMensagem;
  tipo: TipoMensagem;
  texto: string | null;
  arquivoNome: string | null;
  arquivoMime: string | null;
  /**
   * O arquivo ja esta no servidor e pode ser buscado em
   * `/api/mensagens/:id/arquivo` (Fase 15). Falso enquanto o download da fila
   * nao terminou — o painel precisa distinguir "chegando" de "nao veio".
   */
  arquivoDisponivel: boolean;
  /** Transcricao do audio do paciente, so para a equipe (Lote 3). */
  transcricao: string | null;
  statusEntrega: StatusEntrega;
  erro: string | null;
  usuarioId: string | null;
  enviadaEm: Date;
}

export interface DetalheDaConversa {
  conversaId: string;
  status: StatusConversa;
  etapaBot: EtapaBot;
  atendenteId: string | null;
  assumidaEm: Date | null;
  /** Janela de 24h da ETP2: sem ela, so template aprovado. */
  dentroDaJanela: boolean;
  /** Unidade que atende a conversa (Lote 5). */
  unidade: { id: string; nome: string } | null;
  cliente: {
    id: string;
    nome: string | null;
    telefone: string;
    email: string | null;
    idade: number | null;
    cidade: string | null;
    origem: string;
    campanha: string | null;
    tratamento: string | null;
    statusFunil: StatusFunil;
    observacoes: string | null;
    criadoEm: Date;
    /** Consentimento LGPD (ETP15), pedido pelo bot no inicio da triagem. */
    consentimentoEm: Date | null;
    /** Versao do texto aceito (Lote 7); ver CONSENTIMENTOS. */
    consentimentoVersao: number | null;
    consentimentoRecusadoEm: Date | null;
    /** Cadastro ja anonimizado pela politica de retencao ou a pedido. */
    anonimizadoEm: Date | null;
  };
  /** Dentista do agendamento mais recente, quando ja existe um (ETP6). */
  dentista: { id: string; nome: string; especialidade: string | null } | null;
  /**
   * Historico trazido de outra plataforma (Lote 10): quantas mensagens e de
   * onde vieram. Nulo quando o cliente nao tem.
   */
  antesDaTroca: { mensagens: number; origem: string } | null;
}

/** Mensagem do historico de outra plataforma, so para leitura (Lote 10). */
export interface MensagemAntesDaTroca {
  id: string;
  doCliente: boolean;
  /** Quem respondeu pela empresa, quando a planilha dizia. */
  autor: string | null;
  texto: string;
  enviadaEm: Date;
}

export interface AntesDaTroca {
  total: number;
  origem: string | null;
  /** As mais recentes, da mais antiga para a mais nova. */
  mensagens: MensagemAntesDaTroca[];
}

/** Quantas mensagens de antes da troca o painel carrega de uma vez. */
export const LIMITE_ANTES_DA_TROCA = 500;

const JANELA_MS = 24 * 60 * 60 * 1000;

/**
 * Dados do painel de conversas (ETP6).
 *
 * As tres colunas do layout se traduzem em tres leituras: `listar` (esquerda),
 * `mensagens` (centro) e `detalhar` (direita). Escrita: responder o paciente
 * (texto livre dentro da janela de 24h, template fora dela) e anotar sobre ele.
 */
@Injectable()
export class ConversasService {
  private readonly logger = new Logger(ConversasService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly envio: EnvioService,
    private readonly realtime: RealtimeGateway,
    private readonly templates: TemplatesService,
    private readonly recursos: RecursosService,
    private readonly midia: MidiaService,
    private readonly assistente: AssistenteService,
    private readonly unidades: UnidadesService,
  ) {}

  /**
   * Coluna da esquerda. Por padrao esconde conversas encerradas: o atendente
   * quer ver o que esta vivo, e o historico antigo se busca pelo paciente.
   */
  async listar(
    autor: UsuarioAutenticado,
    filtros: { apenasMinhas?: boolean; incluirEncerradas?: boolean; busca?: string } = {},
  ): Promise<ResumoDeConversa[]> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const busca = filtros.busca?.trim();
    // Quem atende uma unidade so ve as conversas dela (Lote 5).
    const porUnidade = await this.unidades.filtroDeConversas(autor);

    const conversas = await prisma.conversa.findMany({
      where: {
        ...(filtros.incluirEncerradas
          ? {}
          : { status: { not: StatusConversa.ENCERRADA } }),
        ...(filtros.apenasMinhas ? { atendenteId: autor.id } : {}),
        ...(porUnidade ? { AND: [porUnidade] } : {}),
      },
      orderBy: { ultimaMensagemEm: 'desc' },
      // Com `nome` cifrado (ETP15) o filtro por nome nao cabe mais no SQL: a
      // busca varre uma janela das conversas mais recentes e filtra depois de
      // decifrar. Ver `cripto/busca.ts`.
      take: busca ? JANELA_DE_BUSCA : 100,
      include: {
        cliente: true,
        unidade: { select: { nome: true } },
        mensagens: {
          // Nota da equipe nao e previa (Lote 4, armadilha 21 do guia): o
          // "devolvida a fila" ou a nota do assistente tomaria o lugar da
          // ultima fala do paciente, que e o que a recepcao precisa ver.
          where: { statusEntrega: { not: StatusEntrega.INTERNA } },
          orderBy: { enviadaEm: 'desc' },
          take: 1,
          select: { texto: true, tipo: true },
        },
      },
    });

    const encontradas = busca
      ? conversas
          .filter((conversa) =>
            combinaComBusca(busca, conversa.cliente.nome, conversa.cliente.telefone),
          )
          .slice(0, 100)
      : conversas;

    return encontradas.map((conversa) => ({
      conversaId: conversa.id,
      clienteId: conversa.clienteId,
      nome: conversa.cliente.nome,
      telefone: conversa.cliente.telefone,
      status: conversa.status,
      etapaBot: conversa.etapaBot,
      atendenteId: conversa.atendenteId,
      atendenteSugeridoId: conversa.atendenteSugeridoId,
      naoLidas: conversa.naoLidas,
      ultimaMensagemEm: conversa.ultimaMensagemEm,
      ultimaMensagem: resumoDaUltima(conversa.mensagens[0]),
      origem: conversa.cliente.origem,
      unidade: conversa.unidade?.nome ?? null,
    }));
  }

  /** Coluna da direita. */
  async detalhar(
    autor: UsuarioAutenticado,
    conversaId: string,
  ): Promise<DetalheDaConversa> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const porUnidade = await this.unidades.filtroDeConversas(autor);
    const conversa = await prisma.conversa.findFirst({
      where: { id: conversaId, ...(porUnidade ? { AND: [porUnidade] } : {}) },
      include: {
        cliente: { include: { campanha: { select: { nome: true } } } },
        campanha: { select: { nome: true } },
        unidade: { select: { id: true, nome: true } },
      },
    });

    if (!conversa) {
      throw new NotFoundException('Conversa nao encontrada');
    }

    const [agendamento, mensagensAntesDaTroca] = await Promise.all([
      prisma.agendamento.findFirst({
        where: { clienteId: conversa.clienteId, dentistaId: { not: null } },
        orderBy: { inicioEm: 'desc' },
        include: { dentista: true },
      }),
      prisma.mensagemImportada.count({
        where: { clienteId: conversa.clienteId },
      }),
    ]);

    return {
      conversaId: conversa.id,
      status: conversa.status,
      etapaBot: conversa.etapaBot,
      atendenteId: conversa.atendenteId,
      assumidaEm: conversa.assumidaEm,
      dentroDaJanela: dentroDaJanela(conversa.ultimaMensagemClienteEm),
      unidade: conversa.unidade,
      cliente: {
        id: conversa.cliente.id,
        nome: conversa.cliente.nome,
        telefone: conversa.cliente.telefone,
        email: conversa.cliente.email,
        idade: conversa.cliente.idade,
        origem: conversa.cliente.origem,
        // A campanha da entrada especifica manda; a do cadastro e o first touch.
        campanha: conversa.campanha?.nome ?? conversa.cliente.campanha?.nome ?? null,
        tratamento: conversa.cliente.tratamento,
        statusFunil: conversa.cliente.statusFunil,
        cidade: conversa.cliente.cidade,
        observacoes: conversa.cliente.observacoes,
        criadoEm: conversa.cliente.criadoEm,
        consentimentoEm: conversa.cliente.consentimentoEm,
        consentimentoVersao: conversa.cliente.consentimentoVersao,
        consentimentoRecusadoEm: conversa.cliente.consentimentoRecusadoEm,
        anonimizadoEm: conversa.cliente.anonimizadoEm,
      },
      dentista: agendamento?.dentista
        ? {
            id: agendamento.dentista.id,
            nome: agendamento.dentista.nome,
            especialidade: agendamento.dentista.especialidade,
          }
        : null,
      antesDaTroca:
        mensagensAntesDaTroca > 0
          ? {
              mensagens: mensagensAntesDaTroca,
              origem: await this.origemAntesDaTroca(prisma, conversa.clienteId),
            }
          : null,
    };
  }

  /**
   * O que o cliente conversou na plataforma anterior (Lote 10), trazido pela
   * importacao. So leitura: nao conta em metrica nem em custo.
   */
  async antesDaTroca(
    autor: UsuarioAutenticado,
    conversaId: string,
  ): Promise<AntesDaTroca> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const { clienteId } = await this.buscar(prisma, conversaId, autor);

    const [total, mensagens] = await Promise.all([
      prisma.mensagemImportada.count({ where: { clienteId } }),
      prisma.mensagemImportada.findMany({
        where: { clienteId },
        orderBy: { enviadaEm: 'desc' },
        take: LIMITE_ANTES_DA_TROCA,
        select: {
          id: true,
          doCliente: true,
          autor: true,
          texto: true,
          enviadaEm: true,
        },
      }),
    ]);

    return {
      total,
      origem: total > 0 ? await this.origemAntesDaTroca(prisma, clienteId) : null,
      mensagens: mensagens.reverse(),
    };
  }

  /** A plataforma da importacao mais recente que trouxe historico do cliente. */
  private async origemAntesDaTroca(
    prisma: PrismaEscopado,
    clienteId: string,
  ): Promise<string> {
    const ultima = await prisma.mensagemImportada.findFirst({
      where: { clienteId },
      orderBy: { criadoEm: 'desc' },
      select: { importacao: { select: { origem: true } } },
    });

    return ultima?.importacao.origem ?? '';
  }

  /**
   * Coluna do centro, da mais antiga para a mais nova. A paginacao anda para
   * tras a partir de `antesDe`, que e como o scroll infinito do painel carrega
   * conversa antiga sem puxar tudo.
   */
  async mensagens(
    autor: UsuarioAutenticado,
    conversaId: string,
    opcoes: { antesDe?: Date; limite?: number } = {},
  ): Promise<MensagemDoPainel[]> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    await this.buscar(prisma, conversaId, autor);

    const mensagens = await prisma.mensagem.findMany({
      where: {
        conversaId,
        ...(opcoes.antesDe ? { enviadaEm: { lt: opcoes.antesDe } } : {}),
      },
      orderBy: { enviadaEm: 'desc' },
      take: Math.min(opcoes.limite ?? PAGINA_DE_MENSAGENS, 200),
    });

    return mensagens.reverse().map((mensagem) => ({
      id: mensagem.id,
      remetente: mensagem.remetente,
      tipo: mensagem.tipo,
      texto: mensagem.texto,
      arquivoNome: mensagem.arquivoNome,
      arquivoMime: mensagem.arquivoMime,
      arquivoDisponivel: mensagem.arquivoUrl !== null,
      transcricao: mensagem.transcricao,
      statusEntrega: mensagem.statusEntrega,
      erro: mensagem.erro,
      usuarioId: mensagem.usuarioId,
      enviadaEm: mensagem.enviadaEm,
    }));
  }

  /**
   * Responder o paciente. So quem assumiu escreve: e a exclusividade da ETP8
   * valendo tambem no envio, e nao apenas na fila.
   */
  async responder(
    autor: UsuarioAutenticado,
    conversaId: string,
    texto: string,
    sugestaoId?: string,
  ): Promise<{ mensagemId: string; waMessageId: string }> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const conversa = await this.buscar(prisma, conversaId, autor);

    if (conversa.atendenteId !== autor.id) {
      throw new ForbiddenException(
        'Assuma a conversa antes de responder o cliente',
      );
    }

    // Gravado ja assinado: o painel mostra exatamente o que o paciente leu.
    const enviado = await this.assinarSeLigado(prisma, autor, texto);

    let resultado;

    try {
      resultado = await this.envio.enviarTexto(
        autor.clinicaId,
        conversaId,
        enviado,
        { remetente: RemetenteMensagem.ATENDENTE, usuarioId: autor.id },
      );
    } catch (erro) {
      // Sem esta traducao a recusa da janela de 24h subia como 500 e o painel
      // mostrava "Erro 500" — bug encontrado pelo `verifica:templates` da Fase
      // 14.5. E resposta esperada, nao falha do servidor, e a mensagem precisa
      // dizer qual e o caminho que funciona.
      if (erro instanceof ForaDaJanelaDe24hError) {
        throw new BadRequestException(
          'Fora da janela de 24 h da Meta: responda com um template aprovado',
        );
      }

      throw erro;
    }

    const mensagem = await prisma.mensagem.findUnique({
      where: { waMessageId: resultado.waMessageId },
      select: { id: true },
    });

    // Sem a assinatura: a comparacao e entre o que o assistente e a pessoa
    // escreveram (Lote 3).
    await this.assistente.registrarResposta(
      autor.clinicaId,
      conversaId,
      texto,
      sugestaoId,
    );

    return {
      mensagemId: mensagem?.id ?? '',
      waMessageId: resultado.waMessageId,
    };
  }

  /**
   * Arquivo do atendente para o paciente (Lote 2, item 12 do comparativo com
   * o guia): foto, audio, video ou documento, com legenda opcional.
   *
   * O arquivo e conferido aqui, antes de gastar upload: tipo na lista da Meta,
   * tamanho no teto do tipo e conteudo que bate com o tipo declarado. Depois
   * fica gravado na pasta de midia, como o que o paciente manda, e o painel
   * mostra exatamente o que saiu. Com a chave `nomeDoAtendente`, o nome vai na
   * legenda (audio nao tem legenda, entao vai sem).
   */
  async responderComMidia(
    autor: UsuarioAutenticado,
    conversaId: string,
    arquivo: ArquivoDoUpload | undefined,
    legenda?: string,
  ): Promise<{ mensagemId: string; waMessageId: string }> {
    if (!arquivo) {
      throw new BadRequestException('Envie o arquivo no campo "arquivo"');
    }

    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const conversa = await this.buscar(prisma, conversaId, autor);

    if (conversa.atendenteId !== autor.id) {
      throw new ForbiddenException(
        'Assuma a conversa antes de responder o cliente',
      );
    }

    const mime = normalizarMime(arquivo.mimetype);
    const regra = regraDeEnvio(mime);

    if (!regra) {
      throw new UnsupportedMediaTypeException(
        `O WhatsApp nao aceita este tipo de arquivo: ${mime || 'desconhecido'}`,
      );
    }

    if (arquivo.size > regra.limiteBytes) {
      throw new PayloadTooLargeException(
        `Arquivo acima do limite da Meta para este tipo (${Math.round(
          regra.limiteBytes / (1024 * 1024),
        )} MB)`,
      );
    }

    if (!conteudoConfere(arquivo.buffer, mime)) {
      throw new UnsupportedMediaTypeException(
        'O conteudo do arquivo nao confere com o tipo dele',
      );
    }

    const texto = legenda?.trim() || undefined;

    if (texto && !regra.aceitaLegenda) {
      throw new BadRequestException(
        'Audio nao leva legenda no WhatsApp: mande o texto em outra mensagem',
      );
    }

    const legendaFinal = regra.aceitaLegenda
      ? await this.legendaAssinada(prisma, autor, texto)
      : undefined;

    if (legendaFinal && legendaFinal.length > LEGENDA_MAXIMA) {
      throw new BadRequestException(
        `A legenda passa de ${LEGENDA_MAXIMA} caracteres`,
      );
    }

    const nome = nomeParaDownload(
      nomeDoUpload(arquivo.originalname),
      mime,
      conversaId,
    );
    const caminho = await this.midia.armazenarEnviada(
      autor.clinicaId,
      arquivo.buffer,
      mime,
    );

    let resultado;

    try {
      resultado = await this.envio.enviarMidia(
        autor.clinicaId,
        conversaId,
        {
          conteudo: arquivo.buffer,
          mime,
          nome,
          tipo: regra.tipoMensagem,
          tipoNaMeta: regra.tipoNaMeta,
          caminho,
        },
        legendaFinal,
        { remetente: RemetenteMensagem.ATENDENTE, usuarioId: autor.id },
      );
    } catch (erro) {
      // Fora da janela a mensagem nem chega a ser criada: o arquivo gravado
      // ficaria orfao no disco.
      if (erro instanceof ForaDaJanelaDe24hError) {
        await this.midia.descartarEnviada(caminho);
        throw new BadRequestException(
          'Fora da janela de 24 h da Meta: responda com um template aprovado',
        );
      }

      throw erro;
    }

    const mensagem = await prisma.mensagem.findUnique({
      where: { waMessageId: resultado.waMessageId },
      select: { id: true },
    });

    return {
      mensagemId: mensagem?.id ?? '',
      waMessageId: resultado.waMessageId,
    };
  }

  /**
   * Legenda com o nome do atendente, se a clinica ligou. Sem legenda, o nome
   * sozinho: e o que diz ao paciente quem mandou a foto.
   */
  private async legendaAssinada(
    prisma: PrismaEscopado,
    autor: UsuarioAutenticado,
    texto: string | undefined,
  ): Promise<string | undefined> {
    const assinada = (await this.assinarSeLigado(prisma, autor, texto ?? ''))
      .trimEnd();

    return assinada || undefined;
  }

  /** Nome do atendente no comeco da mensagem, se a clinica ligou (Lote 2). */
  private async assinarSeLigado(
    prisma: PrismaEscopado,
    autor: UsuarioAutenticado,
    texto: string,
  ): Promise<string> {
    if (!(await this.recursos.ligado(autor.clinicaId, 'nomeDoAtendente'))) {
      return texto;
    }

    const usuario = await prisma.usuario.findUnique({
      where: { id: autor.id },
      select: { nome: true },
    });

    return assinar(texto, usuario?.nome);
  }

  /**
   * Envio manual de template (ETP2), aberto na Fase 14.5.
   *
   * Existe para fechar um beco sem saida: fora da janela de 24h o composer
   * bloqueia e avisa "so e possivel responder com template" — e ate aqui nao
   * havia como enviar um. O atendente lia o aviso e nao tinha o que fazer.
   *
   * Nao ha bloqueio para enviar template **dentro** da janela: a Meta permite,
   * e ha casos legitimos (reenviar a confirmacao formal de um agendamento). O
   * painel so oferece o botao quando a janela fechou, porque dentro dela o
   * texto livre e gratuito e mais natural — mas isso e escolha de interface,
   * nao regra de negocio, e travar aqui seria arbitrario.
   */
  async enviarTemplate(
    autor: UsuarioAutenticado,
    conversaId: string,
    templateId: string,
    valores: string[],
  ): Promise<{ mensagemId: string; waMessageId: string; texto: string }> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const conversa = await this.buscar(prisma, conversaId, autor);

    if (conversa.atendenteId !== autor.id) {
      throw new ForbiddenException(
        'Assuma a conversa antes de responder o cliente',
      );
    }

    const template = await this.templates.buscar(autor.clinicaId, templateId);

    if (template.status !== StatusAprovacaoMeta.APROVADO) {
      throw new BadRequestException(
        `O template "${template.nome}" ainda nao esta aprovado na Meta`,
      );
    }

    const esperado = quantidadeDeParametros(template.texto);

    if (valores.length !== esperado) {
      throw new BadRequestException(
        `O template "${template.nome}" precisa de ${esperado} valor(es), mas vieram ${valores.length}`,
      );
    }

    if (valores.some((valor) => valor.trim() === '')) {
      // A Meta recusa parametro vazio, e o erro dela nao diz qual dos campos e.
      throw new BadRequestException('Preencha todos os campos do template');
    }

    const resultado = await this.envio.enviarTemplate(
      autor.clinicaId,
      conversaId,
      {
        nome: template.metaTemplateName ?? template.nome,
        idioma: template.idioma,
        parametros: valores,
      },
      { remetente: RemetenteMensagem.ATENDENTE, usuarioId: autor.id },
    );

    const mensagem = await prisma.mensagem.findUnique({
      where: { waMessageId: resultado.waMessageId },
      select: { id: true },
    });

    this.logger.log(
      `Template ${template.nome} enviado na conversa ${conversaId} por ${autor.email}`,
    );

    return {
      mensagemId: mensagem?.id ?? '',
      waMessageId: resultado.waMessageId,
      texto: preencher(template.texto, valores),
    };
  }

  /** Zera o contador de nao lidas (ETP13 usa o mesmo numero no badge). */
  async marcarComoLida(
    autor: UsuarioAutenticado,
    conversaId: string,
  ): Promise<{ naoLidas: number }> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    await this.buscar(prisma, conversaId, autor);

    await prisma.conversa.update({
      where: { id: conversaId },
      data: { naoLidas: 0 },
    });

    this.realtime.broadcastParaClinica(autor.clinicaId, 'conversa:lida', {
      conversaId,
      usuarioId: autor.id,
    });

    return { naoLidas: 0 };
  }

  /**
   * Anotacoes e nome do paciente (coluna direita da ETP6). Telefone e origem nao
   * sao editaveis: um vem da Meta, o outro e a atribuicao que sustenta o ROI da
   * ETP12.
   */
  async atualizarCliente(
    autor: UsuarioAutenticado,
    conversaId: string,
    dados: {
      nome?: string;
      cidade?: string;
      observacoes?: string;
      consentimento?: boolean;
    },
  ): Promise<DetalheDaConversa> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    const conversa = await this.buscar(prisma, conversaId, autor);

    const podeEditar =
      autor.papel !== PapelUsuario.ATENDENTE ||
      conversa.atendenteId === autor.id;

    if (!podeEditar) {
      throw new ForbiddenException(
        'Somente quem esta atendendo (ou a supervisao) pode editar o cadastro',
      );
    }

    await prisma.cliente.update({
      where: { id: conversa.clienteId },
      data: {
        ...(dados.nome !== undefined ? { nome: dados.nome.trim() || null } : {}),
        ...(dados.cidade !== undefined
          ? { cidade: dados.cidade.trim() || null }
          : {}),
        ...(dados.observacoes !== undefined
          ? { observacoes: dados.observacoes.trim() || null }
          : {}),
        // Registro manual do consentimento (ETP15). Nunca desmarca: retirar
        // consentimento e pedido de exclusao, e passa pelo modulo de LGPD. O
        // atendente explica os termos do texto em uso, entao grava a versao dele.
        ...(dados.consentimento === true
          ? {
              consentimentoEm: new Date(),
              consentimentoVersao: VERSAO_DO_CONSENTIMENTO,
              consentimentoRecusadoEm: null,
            }
          : {}),
      },
    });

    return this.detalhar(autor, conversaId);
  }

  /**
   * A conversa, se quem pede a enxerga. Conversa de unidade que a pessoa nao
   * atende da o mesmo 404 da que nao existe (Lote 5): distinguir contaria o
   * que ha do outro lado.
   */
  private async buscar(
    prisma: PrismaEscopado,
    conversaId: string,
    autor: UsuarioAutenticado,
  ) {
    const porUnidade = await this.unidades.filtroDeConversas(autor);
    const conversa = await prisma.conversa.findFirst({
      where: { id: conversaId, ...(porUnidade ? { AND: [porUnidade] } : {}) },
      select: { id: true, clienteId: true, atendenteId: true, status: true },
    });

    if (!conversa) {
      throw new NotFoundException('Conversa nao encontrada');
    }

    return conversa;
  }
}

function dentroDaJanela(ultimaMensagemClienteEm: Date | null): boolean {
  return (
    ultimaMensagemClienteEm !== null &&
    Date.now() - ultimaMensagemClienteEm.getTime() < JANELA_MS
  );
}

/** Previa na lista: midia sem legenda mostra o tipo em vez de linha vazia. */
function resumoDaUltima(
  mensagem: { texto: string | null; tipo: TipoMensagem } | undefined,
): string | null {
  if (!mensagem) {
    return null;
  }

  if (mensagem.texto) {
    return mensagem.texto;
  }

  const rotulos: Partial<Record<TipoMensagem, string>> = {
    [TipoMensagem.IMAGEM]: '📷 Imagem',
    [TipoMensagem.AUDIO]: '🎤 Áudio',
    [TipoMensagem.VIDEO]: '🎬 Vídeo',
    [TipoMensagem.DOCUMENTO]: '📎 Documento',
    [TipoMensagem.STICKER]: 'Figurinha',
    [TipoMensagem.LOCALIZACAO]: '📍 Localização',
    [TipoMensagem.CONTATO]: 'Contato',
  };

  return rotulos[mensagem.tipo] ?? null;
}
