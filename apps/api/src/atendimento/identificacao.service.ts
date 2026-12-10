import { Injectable, Logger } from '@nestjs/common';
import {
  CanalCampanha,
  Prisma,
  RemetenteMensagem,
  StatusConversa,
  StatusFunil,
} from '@prisma/client';
import { variantesDeTelefone } from '../cripto/busca';
import { PrismaService } from '../prisma/prisma.service';
import { PrismaEscopado } from '../prisma/tenant';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { EventoMensagemRecebida } from '../whatsapp/payload';
import {
  CAMPANHA_ORGANICA,
  OrigemResolvida,
  resolverOrigem,
} from './origem';
import { codigoNoTexto } from '../unidades/unidade';
import { mascararTelefone } from '../logs/mascarar';

export interface ResultadoIdentificacao {
  clienteId: string;
  conversaId: string;
  mensagemId?: string;
  /** A mensagem ja havia sido registrada antes (reentrega da Meta). */
  duplicada: boolean;
  /** O cliente foi criado agora por esta mensagem. */
  novoCliente: boolean;
  /** O telefone ja estava cadastrado antes desta mensagem (ETP1). */
  recorrente: boolean;
  /** A conversa foi aberta agora. */
  novaConversa: boolean;
  /** Conversa vai para o bot (triagem da ETP11) ou direto para a fila. */
  statusConversa: StatusConversa;
  /** Quem ja tinha assumido a conversa, quando alguem tinha (ETP8/ETP13). */
  atendenteId: string | null;
  /** Nome cadastrado do paciente, que nem sempre e o nome do perfil da Meta. */
  nomeCliente: string | null;
  origem: OrigemResolvida;
  campanhaId?: string;
}

/** Colunas do kanban que representam um ciclo encerrado (ETP7). */
const ESTADOS_TERMINAIS: StatusFunil[] = [
  StatusFunil.CONCLUIDO,
  StatusFunil.PERDIDO,
  StatusFunil.FALTOU,
];

type Tx = Omit<PrismaEscopado, '$transaction' | '$connect' | '$disconnect'>;

/**
 * Identificacao do lead e atribuicao de origem (ETP5/ETP10, Fase 5).
 *
 * Transforma um evento `MENSAGEM_RECEBIDA` do webhook em dado de dominio:
 * cliente, conversa e mensagem, com a origem resolvida e a campanha amarrada.
 *
 * Regras que vem do plano:
 *   - **Recorrente por telefone (ETP1):** o telefone e a chave de negocio. Quem ja
 *     esta cadastrado pula coleta de dados e triagem e vai direto para a fila,
 *     com o historico carregado.
 *   - **Origem (ETP10):** `referral` primeiro, UTM depois, texto do link como
 *     ultimo recurso, "Organico" como default.
 *   - **Janela de 24h (ETP2):** so mensagem do cliente reabre a janela, por isso
 *     `ultima_mensagem_cliente_em` e atualizada aqui.
 *
 * Idempotencia: a unique de `mensagens.wa_message_id` e a fronteira. Reprocessar
 * o mesmo evento nao cria mensagem repetida nem incrementa contador duas vezes,
 * porque o insert da mensagem acontece dentro da mesma transacao dos contadores.
 */
@Injectable()
export class IdentificacaoService {
  private readonly logger = new Logger(IdentificacaoService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async processarMensagem(
    clinicaId: string,
    evento: EventoMensagemRecebida,
    eventoId?: string,
    /** Guarda contra loop: a corrida entre duas entregas se resolve em uma volta. */
    tentativa = 0,
  ): Promise<ResultadoIdentificacao> {
    const prisma = this.prisma.paraClinica(clinicaId);
    const origem = resolverOrigem(evento);

    // Caminho rapido para a reentrega: evita abrir transacao para nada.
    const jaRegistrada = await prisma.mensagem.findUnique({
      where: { waMessageId: evento.waMessageId },
      select: {
        id: true,
        conversaId: true,
        conversa: {
          select: {
            clienteId: true,
            atendenteId: true,
            cliente: { select: { nome: true } },
          },
        },
      },
    });

    if (jaRegistrada) {
      await this.concluirEvento(prisma, eventoId);

      return {
        clienteId: jaRegistrada.conversa.clienteId,
        conversaId: jaRegistrada.conversaId,
        mensagemId: jaRegistrada.id,
        duplicada: true,
        novoCliente: false,
        recorrente: true,
        novaConversa: false,
        statusConversa: StatusConversa.BOT,
        atendenteId: jaRegistrada.conversa.atendenteId,
        nomeCliente: jaRegistrada.conversa.cliente.nome,
        origem,
      };
    }

    try {
      const resultado = await prisma.$transaction(async (tx) =>
        this.registrar(tx as Tx, clinicaId, evento, origem, eventoId),
      );

      this.notificar(clinicaId, evento, resultado);

      return resultado;
    } catch (erro) {
      // Duas entregas simultaneas da mesma mensagem: a unique decide, a
      // transacao perdedora volta atras e o resultado e uma duplicata.
      if (
        erro instanceof Prisma.PrismaClientKnownRequestError &&
        erro.code === 'P2002' &&
        tentativa === 0
      ) {
        this.logger.log(
          `Mensagem ${evento.waMessageId} registrada em paralelo — refazendo a leitura`,
        );

        return this.processarMensagem(clinicaId, evento, eventoId, 1);
      }

      throw erro;
    }
  }

  private async registrar(
    tx: Tx,
    clinicaId: string,
    evento: EventoMensagemRecebida,
    origem: OrigemResolvida,
    eventoId: string | undefined,
  ): Promise<ResultadoIdentificacao> {
    const campanhaId = await this.resolverCampanha(tx, clinicaId, origem);

    const existente =
      (await tx.cliente.findUnique({
        where: { clinicaId_telefone: { clinicaId, telefone: evento.telefone } },
      })) ?? (await this.pelaOutraForma(tx, evento.telefone));

    const cliente =
      existente ??
      (await tx.cliente.create({
        data: {
          clinicaId,
          telefone: evento.telefone,
          nome: evento.nomePerfil,
          origem: origem.rotulo,
          campanhaId,
        },
      }));

    const recorrente = existente !== null;

    if (existente) {
      await this.atualizarClienteRecorrente(tx, existente, evento);
    }

    // ETP1: quem ja tem cadastro completo pula a triagem. Um lead que abandonou
    // a triagem antes de informar o tratamento volta para o bot — ir direto para
    // a fila entregaria ao atendente uma conversa sem dado nenhum.
    //
    // Desde a Fase 14 o consentimento (ETP15) entra no criterio: paciente
    // cadastrado antes desta fase passa uma vez pelo bot so para aceitar, e
    // quem recusou volta a ser perguntado se escrever de novo — a recusa vale
    // para o atendimento daquele momento, nao e uma marca permanente.
    const precisaTriagem =
      !recorrente ||
      !cliente.nome ||
      !cliente.tratamento ||
      !cliente.consentimentoEm;

    const aberta = await tx.conversa.findFirst({
      where: { clienteId: cliente.id, status: { not: StatusConversa.ENCERRADA } },
      orderBy: { ultimaMensagemEm: 'desc' },
    });

    // Unidade da conversa (Lote 5): a do link da unidade, quando a mensagem
    // traz a marca dele ("#zona-sul"); senao, para quem volta, a da conversa
    // anterior, se segue ativa. Com ela o bot nao pergunta e a conversa cai
    // na equipe certa.
    const doLink = await this.unidadeDoLink(tx, evento.texto);
    const unidadeId =
      doLink ??
      (aberta || !recorrente ? null : await this.unidadeAnterior(tx, cliente.id));

    const conversa = aberta
      ? await this.atualizarConversa(tx, aberta, evento, campanhaId, doLink)
      : await tx.conversa.create({
          data: {
            clinicaId,
            clienteId: cliente.id,
            ...(unidadeId ? { unidadeId } : {}),
            status: precisaTriagem
              ? StatusConversa.BOT
              : StatusConversa.AGUARDANDO,
            // Quem dispensa triagem ja chega esperando gente (Lote 2).
            escaladaEm: precisaTriagem ? null : evento.enviadaEm,
            esperaDesde: precisaTriagem ? null : evento.enviadaEm,
            campanhaId,
            referral: (evento.referral ?? undefined) as Prisma.InputJsonValue,
            naoLidas: 1,
            ultimaMensagemEm: evento.enviadaEm,
            ultimaMensagemClienteEm: evento.enviadaEm,
          },
        });

    const mensagem = await tx.mensagem.create({
      data: {
        clinicaId,
        conversaId: conversa.id,
        remetente: RemetenteMensagem.CLIENTE,
        tipo: evento.tipoMensagem,
        texto: evento.texto,
        arquivoId: evento.midia?.id,
        arquivoNome: evento.midia?.nome,
        arquivoMime: evento.midia?.mime,
        waMessageId: evento.waMessageId,
        enviadaEm: evento.enviadaEm,
      },
      select: { id: true },
    });

    await this.concluirEvento(tx, eventoId);

    return {
      clienteId: cliente.id,
      conversaId: conversa.id,
      mensagemId: mensagem.id,
      duplicada: false,
      novoCliente: !recorrente,
      recorrente,
      novaConversa: aberta === null,
      statusConversa: conversa.status,
      atendenteId: conversa.atendenteId,
      nomeCliente: cliente.nome ?? evento.nomePerfil ?? null,
      origem,
      campanhaId: campanhaId ?? undefined,
    };
  }

  /** Unidade ativa com o codigo marcado no texto do link, se houver. */
  private async unidadeDoLink(
    tx: Tx,
    texto: string | undefined,
  ): Promise<string | null> {
    const codigo = codigoNoTexto(texto);

    if (!codigo) {
      return null;
    }

    const unidade = await tx.unidade.findFirst({
      where: { codigo, ativa: true },
      select: { id: true },
    });

    return unidade?.id ?? null;
  }

  /** Unidade ativa da conversa mais recente do paciente que tinha uma. */
  /**
   * O mesmo celular com o nono, ou sem ele (Lote 10). A Meta entrega o
   * `wa_id` sem o nono para varios DDDs, e o cadastro importado de outra
   * plataforma pode estar com ele. Achando, o telefone do cadastro passa a ser
   * o da Meta: e para ele que a resposta vai, e a proxima mensagem ja casa de
   * primeira.
   */
  private async pelaOutraForma(tx: Tx, telefone: string) {
    const outras = variantesDeTelefone(telefone).filter(
      (forma) => forma !== telefone,
    );

    if (outras.length === 0) {
      return null;
    }

    const cliente = await tx.cliente.findFirst({
      where: { telefone: { in: outras }, anonimizadoEm: null },
    });

    if (!cliente) {
      return null;
    }

    this.logger.log(
      `Cliente ${cliente.id} reconhecido pelo telefone com outra forma do nono digito`,
    );

    return tx.cliente.update({
      where: { id: cliente.id },
      data: { telefone },
    });
  }

  private async unidadeAnterior(
    tx: Tx,
    clienteId: string,
  ): Promise<string | null> {
    const anterior = await tx.conversa.findFirst({
      where: { clienteId, unidade: { is: { ativa: true } } },
      orderBy: { criadoEm: 'desc' },
      select: { unidadeId: true },
    });

    return anterior?.unidadeId ?? null;
  }

  /**
   * Origem e campanha do cliente sao "first touch": nao sobrescrevemos a
   * atribuicao de quem chegou por um anuncio antigo. O que pode ser preenchido e
   * o que estava faltando.
   */
  private async atualizarClienteRecorrente(
    tx: Tx,
    cliente: { id: string; nome: string | null; statusFunil: StatusFunil },
    evento: EventoMensagemRecebida,
  ): Promise<void> {
    const nome = !cliente.nome && evento.nomePerfil ? evento.nomePerfil : undefined;
    // Paciente que voltou a falar sai de um estado terminal do kanban: sem isso
    // ele continuaria arquivado como concluido/perdido enquanto conversa.
    const statusFunil = ESTADOS_TERMINAIS.includes(cliente.statusFunil)
      ? StatusFunil.EM_ATENDIMENTO
      : undefined;

    if (!nome && !statusFunil) {
      return;
    }

    await tx.cliente.update({
      where: { id: cliente.id },
      data: { ...(nome ? { nome } : {}), ...(statusFunil ? { statusFunil } : {}) },
    });
  }

  private async atualizarConversa(
    tx: Tx,
    conversa: {
      id: string;
      status: StatusConversa;
      campanhaId: string | null;
      referral: Prisma.JsonValue | null;
      naoLidas: number;
      ultimaMensagemEm: Date | null;
      esperaDesde?: Date | null;
      unidadeId?: string | null;
    },
    evento: EventoMensagemRecebida,
    campanhaId: string | undefined,
    unidadeDoLink: string | null = null,
  ) {
    // Paciente que escreve sem ninguem estar devendo resposta abre um ciclo de
    // espera novo (Lote 2). Com o bot, quem responde e a triagem.
    const abreEspera =
      conversa.status !== StatusConversa.BOT && !conversa.esperaDesde;

    // Evento fora de ordem nao pode puxar a ultima mensagem para tras.
    const ultimaMensagemEm =
      conversa.ultimaMensagemEm && conversa.ultimaMensagemEm > evento.enviadaEm
        ? conversa.ultimaMensagemEm
        : evento.enviadaEm;

    return tx.conversa.update({
      where: { id: conversa.id },
      data: {
        naoLidas: { increment: 1 },
        ultimaMensagemEm,
        // Janela de 24h da ETP2: so mensagem do cliente reabre.
        ultimaMensagemClienteEm: evento.enviadaEm,
        // Conversa aberta sem atribuicao que recebe um clique de anuncio agora
        // passa a ter uma; nunca trocamos uma atribuicao ja existente.
        ...(!conversa.campanhaId && campanhaId ? { campanhaId } : {}),
        ...(!conversa.referral && evento.referral
          ? { referral: evento.referral as Prisma.InputJsonValue }
          : {}),
        // Mesma regra para a unidade: o link so preenche a que faltava.
        ...(!conversa.unidadeId && unidadeDoLink
          ? { unidadeId: unidadeDoLink }
          : {}),
        ...(abreEspera
          ? {
              esperaDesde: evento.enviadaEm,
              alertaSemRespostaEm: null,
              alertaSupervisaoEm: null,
            }
          : {}),
      },
    });
  }

  /**
   * Encontra ou cria a campanha da origem.
   *
   * Anuncio novo cria campanha automaticamente: sem isso, todo lead de um anuncio
   * ainda nao cadastrado ficaria orfao e o ROI da ETP12 nao fecharia. A clinica
   * pode renomear depois — o vinculo e pelo `meta_anuncio_id`, nao pelo nome.
   */
  private async resolverCampanha(
    tx: Tx,
    clinicaId: string,
    origem: OrigemResolvida,
  ): Promise<string | undefined> {
    if (!origem.campanha) {
      if (origem.canal !== CanalCampanha.ORGANICO) {
        // TEXTO_LINK: sabemos o canal, mas nao a campanha (ver origem.ts).
        return undefined;
      }

      const organica = await tx.campanha.findUnique({
        where: { clinicaId_nome: { clinicaId, nome: CAMPANHA_ORGANICA } },
        select: { id: true },
      });

      return organica?.id;
    }

    const { nome, anuncioId, utmSource, utmMedium, utmCampaign } = origem.campanha;
    const dados = {
      clinicaId,
      canal: origem.canal,
      metaAnuncioId: anuncioId,
      utmSource,
      utmMedium,
      utmCampaign,
    };

    if (anuncioId) {
      try {
        const campanha = await tx.campanha.upsert({
          where: { clinicaId_metaAnuncioId: { clinicaId, metaAnuncioId: anuncioId } },
          update: {},
          create: { ...dados, nome },
          select: { id: true },
        });

        return campanha.id;
      } catch (erro) {
        // Dois anuncios diferentes com o mesmo titulo: o nome e unico por
        // clinica, entao o segundo recebe o id do anuncio como desambiguador.
        if (
          erro instanceof Prisma.PrismaClientKnownRequestError &&
          erro.code === 'P2002'
        ) {
          const campanha = await tx.campanha.upsert({
            where: {
              clinicaId_metaAnuncioId: { clinicaId, metaAnuncioId: anuncioId },
            },
            update: {},
            create: { ...dados, nome: `${nome} (${anuncioId})` },
            select: { id: true },
          });

          return campanha.id;
        }

        throw erro;
      }
    }

    const campanha = await tx.campanha.upsert({
      where: { clinicaId_nome: { clinicaId, nome } },
      update: {},
      create: { ...dados, nome },
      select: { id: true },
    });

    return campanha.id;
  }

  private async concluirEvento(
    tx: Tx,
    eventoId: string | undefined,
  ): Promise<void> {
    if (!eventoId) {
      return;
    }

    await tx.webhookEvento.update({
      where: { id: eventoId },
      data: { processadoEm: new Date(), erro: null },
    });
  }

  private notificar(
    clinicaId: string,
    evento: EventoMensagemRecebida,
    resultado: ResultadoIdentificacao,
  ): void {
    this.logger.log(
      `${resultado.novoCliente ? 'Lead novo' : 'Cliente recorrente'} ${mascararTelefone(
        evento.telefone,
      )}: conversa ${resultado.conversaId} (${resultado.statusConversa}), origem ${
        resultado.origem.rotulo
      } via ${resultado.origem.fonte}`,
    );

    this.realtime.broadcastParaClinica(clinicaId, 'atendimento:mensagem', {
      clienteId: resultado.clienteId,
      conversaId: resultado.conversaId,
      mensagemId: resultado.mensagemId,
      telefone: evento.telefone,
      // Nome cadastrado primeiro: o perfil da Meta so vem em algumas entregas, e
      // o aviso da ETP13 nao deve alternar entre nome e telefone.
      nome: resultado.nomeCliente ?? evento.nomePerfil ?? null,
      tipoMensagem: evento.tipoMensagem,
      texto: evento.texto,
      statusConversa: resultado.statusConversa,
      // Quem e o dono da conversa decide se o aviso da ETP13 e "para mim".
      atendenteId: resultado.atendenteId,
      novoCliente: resultado.novoCliente,
      origem: resultado.origem.rotulo,
      enviadaEm: evento.enviadaEm.toISOString(),
    });
  }
}
