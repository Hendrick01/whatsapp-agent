import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  PapelUsuario,
  RemetenteMensagem,
  StatusConversa,
  StatusEntrega,
  TipoMensagem,
} from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { PrismaEscopado } from '../prisma/tenant';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { RecursosService } from '../recursos/recursos.service';
import { atendeAUnidade } from '../unidades/unidade';
import { UnidadesService } from '../unidades/unidades.service';
import { escolherAtendente } from './distribuicao';

/** Prazo da auto-liberacao, travado na ETP8 em 2026-08-12. */
export const MINUTOS_ATE_LIBERAR = 15;

/** Papeis que atendem no WhatsApp. Dentista nao entra na fila. */
/**
 * Ate quantos dias depois da ultima resposta a volta do paciente ainda vai
 * para quem o atendeu (Lote 2). Uma semana cobre o "vou ver e te falo" comum.
 */
export const DIAS_DO_RETORNO = 7;

export const PAPEIS_DE_ATENDIMENTO: PapelUsuario[] = [
  PapelUsuario.ADMIN,
  PapelUsuario.SUPERVISOR,
  PapelUsuario.ATENDENTE,
];

export interface ItemDaFila {
  conversaId: string;
  clienteId: string;
  nome: string | null;
  telefone: string;
  origem: string;
  tratamento: string | null;
  ultimaMensagemEm: Date | null;
  naoLidas: number;
  esperandoDesde: Date;
  atendenteSugeridoId: string | null;
  /** Nome da unidade (Lote 5); nulo em clinica de uma so. */
  unidade: string | null;
}

/** O que o item da fila precisa ler da conversa. */
const COM_CLIENTE_E_UNIDADE = {
  cliente: true,
  unidade: { select: { nome: true } },
} as const;

export interface ConversaEmAtendimento extends ItemDaFila {
  assumidaEm: Date | null;
  ultimaRespostaAtendenteEm: Date | null;
  /** Minutos restantes ate a auto-liberacao (ETP8). */
  minutosAteLiberar: number;
}

/**
 * Fila multiatendente (ETP8/ETP9).
 *
 * Regras que vem travadas do plano:
 *   - a conversa entra na fila quando a triagem termina, e **so o claim manual**
 *     tira dela: a distribuicao automatica sugere, nao reserva (ETP9);
 *   - depois de assumida, ninguem mais responde aquele paciente — o segundo
 *     claim recebe 409;
 *   - **15 minutos sem resposta** devolvem a conversa para a fila (ETP8), para o
 *     lead nao ficar preso com quem saiu para o almoco;
 *   - supervisor pode transferir a qualquer momento;
 *   - o balanceamento so considera atendente **online** (ETP9).
 *
 * Toda mudanca de mao fica registrada como nota interna no historico da conversa
 * (`remetente = SISTEMA`, `status = INTERNA`), para o painel da ETP6 contar a
 * historia sem inventar campos novos.
 */
@Injectable()
export class FilaService {
  private readonly logger = new Logger(FilaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly recursos: RecursosService,
    private readonly unidades: UnidadesService,
  ) {}

  async listar(autor: UsuarioAutenticado): Promise<ItemDaFila[]> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    // Quem atende uma unidade so ve a fila dela (Lote 5).
    const porUnidade = await this.unidades.filtroDeConversas(autor);

    const conversas = await prisma.conversa.findMany({
      where: {
        status: StatusConversa.AGUARDANDO,
        ...(porUnidade ? { AND: [porUnidade] } : {}),
      },
      orderBy: { ultimaMensagemEm: 'asc' },
      include: COM_CLIENTE_E_UNIDADE,
    });

    return conversas.map((conversa) => this.paraItem(conversa));
  }

  async minhas(autor: UsuarioAutenticado): Promise<ConversaEmAtendimento[]> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);

    const conversas = await prisma.conversa.findMany({
      where: {
        status: StatusConversa.EM_ATENDIMENTO,
        atendenteId: autor.id,
      },
      orderBy: { ultimaMensagemEm: 'desc' },
      include: COM_CLIENTE_E_UNIDADE,
    });

    return conversas.map((conversa) => ({
      ...this.paraItem(conversa),
      assumidaEm: conversa.assumidaEm,
      ultimaRespostaAtendenteEm: conversa.ultimaRespostaAtendenteEm,
      minutosAteLiberar: minutosRestantes(conversa),
    }));
  }

  /**
   * Assume a conversa. Aceita tambem conversa ainda com o bot: um atendente que
   * entra no meio da triagem assume o paciente, e a triagem nunca retoma uma
   * conversa que saiu do estado BOT (ETP11).
   */
  async assumir(
    autor: UsuarioAutenticado,
    conversaId: string,
  ): Promise<ConversaEmAtendimento> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    await this.unidades.conferirConversa(autor, conversaId);
    const conversa = await this.buscar(prisma, conversaId);

    if (conversa.status === StatusConversa.ENCERRADA) {
      throw new ConflictException('Conversa encerrada');
    }

    if (
      conversa.atendenteId &&
      conversa.atendenteId !== autor.id &&
      conversa.status === StatusConversa.EM_ATENDIMENTO
    ) {
      throw new ConflictException(
        'Conversa ja esta em atendimento com outro atendente',
      );
    }

    // Ja e minha: nao registra nota nem reinicia o relogio a cada clique.
    if (
      conversa.atendenteId === autor.id &&
      conversa.status === StatusConversa.EM_ATENDIMENTO
    ) {
      return this.emAtendimento(prisma, conversaId);
    }

    const agora = new Date();

    await prisma.conversa.update({
      where: { id: conversaId },
      data: {
        status: StatusConversa.EM_ATENDIMENTO,
        atendenteId: autor.id,
        assumidaEm: agora,
        ultimaRespostaAtendenteEm: null,
        atendenteSugeridoId: null,
        sugeridoEm: null,
      },
    });

    // Clicar em assumir e prova de presenca melhor do que qualquer heuristica.
    await prisma.usuario.update({
      where: { id: autor.id },
      data: { online: true },
    });

    await this.registrarNota(
      prisma,
      autor.clinicaId,
      conversaId,
      `Atendimento assumido por ${autor.email}.`,
    );

    this.avisar(autor.clinicaId, 'fila:conversa-assumida', {
      conversaId,
      atendenteId: autor.id,
    });

    this.logger.log(`Conversa ${conversaId} assumida por ${autor.email}`);

    return this.emAtendimento(prisma, conversaId);
  }

  /** Devolve a conversa para a fila e ja sugere o proximo atendente. */
  async liberar(
    autor: UsuarioAutenticado,
    conversaId: string,
    motivo = 'liberada pelo atendente',
  ): Promise<ItemDaFila> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    await this.unidades.conferirConversa(autor, conversaId);
    const conversa = await this.buscar(prisma, conversaId);

    if (conversa.status !== StatusConversa.EM_ATENDIMENTO) {
      throw new ConflictException('Conversa nao esta em atendimento');
    }

    const ehSupervisao = autor.papel !== PapelUsuario.ATENDENTE;

    if (conversa.atendenteId !== autor.id && !ehSupervisao) {
      throw new ForbiddenException(
        'Somente quem assumiu (ou a supervisao) pode liberar a conversa',
      );
    }

    await this.devolverParaFila(
      prisma,
      autor.clinicaId,
      conversaId,
      `Conversa devolvida a fila (${motivo}).`,
    );

    const item = (await this.naFila(prisma, conversaId))!;

    this.avisar(autor.clinicaId, 'fila:conversa-liberada', {
      conversaId,
      motivo,
      // O nome vai junto para o aviso da ETP13 nao precisar de outra requisicao
      // so para dizer quem voltou para a fila.
      nome: item.nome ?? item.telefone,
    });

    return item;
  }

  /** Reatribuicao manual (ETP8): so supervisao. */
  async transferir(
    autor: UsuarioAutenticado,
    conversaId: string,
    paraUsuarioId: string,
  ): Promise<ConversaEmAtendimento> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);
    await this.unidades.conferirConversa(autor, conversaId);
    const conversa = await this.buscar(prisma, conversaId);

    if (conversa.status === StatusConversa.ENCERRADA) {
      throw new ConflictException('Conversa encerrada');
    }

    const destino = await prisma.usuario.findFirst({
      where: {
        id: paraUsuarioId,
        ativo: true,
        papel: { in: PAPEIS_DE_ATENDIMENTO },
      },
      select: { id: true, email: true, papel: true, unidadeIds: true },
    });

    if (!destino) {
      throw new NotFoundException(
        'Atendente de destino nao encontrado nesta empresa',
      );
    }

    // Passar para quem nao enxerga a conversa a deixaria sem dono (Lote 5).
    if (!atendeAUnidade(destino, conversa.unidadeId)) {
      throw new BadRequestException(
        'Essa pessoa não atende a unidade desta conversa',
      );
    }

    const agora = new Date();

    await prisma.conversa.update({
      where: { id: conversaId },
      data: {
        status: StatusConversa.EM_ATENDIMENTO,
        atendenteId: destino.id,
        // O prazo de 15 min reinicia para quem recebeu.
        assumidaEm: agora,
        ultimaRespostaAtendenteEm: null,
        atendenteSugeridoId: null,
        sugeridoEm: null,
      },
    });

    await this.registrarNota(
      prisma,
      autor.clinicaId,
      conversaId,
      `Conversa transferida por ${autor.email} para ${destino.email}.`,
    );

    this.avisar(autor.clinicaId, 'fila:conversa-transferida', {
      conversaId,
      deAtendenteId: conversa.atendenteId,
      paraAtendenteId: destino.id,
    });

    this.logger.log(
      `Conversa ${conversaId} transferida por ${autor.email} para ${destino.email}`,
    );

    return this.emAtendimento(prisma, conversaId);
  }

  /**
   * Presenca do atendente (ETP9). Ficar offline devolve as sugestoes pendentes
   * para a distribuicao, mas nao mexe no que ja foi assumido: conversa assumida
   * so sai das maos de alguem por liberacao, transferencia ou timeout.
   */
  async definirPresenca(
    autor: UsuarioAutenticado,
    online: boolean,
  ): Promise<{ online: boolean; sugestoesRedistribuidas: number }> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);

    await prisma.usuario.update({
      where: { id: autor.id },
      data: { online },
    });

    let sugestoesRedistribuidas = 0;

    if (!online) {
      const pendentes = await prisma.conversa.findMany({
        where: {
          status: StatusConversa.AGUARDANDO,
          atendenteSugeridoId: autor.id,
        },
        select: { id: true },
      });

      for (const conversa of pendentes) {
        await this.sugerirAtendente(autor.clinicaId, conversa.id);
      }

      sugestoesRedistribuidas = pendentes.length;
    }

    this.avisar(autor.clinicaId, 'fila:presenca', {
      usuarioId: autor.id,
      online,
    });

    return { online, sugestoesRedistribuidas };
  }

  /**
   * A pessoa deixou de atender (Lote 16): foi desativada ou passou a uma funcao
   * que nao ve as conversas. O que ela tinha assumido volta para a fila na
   * hora, sem esperar os 15 minutos da auto-liberacao, e o que estava sugerido
   * a ela e sugerido a outro. Chame depois de gravar a mudanca: a distribuicao
   * so deixa a pessoa de fora se o banco ja disser que ela nao atende.
   */
  async devolverTudoDe(
    usuario: { id: string; clinicaId: string },
    motivo: string,
  ): Promise<number> {
    const prisma = this.prisma.paraClinica(usuario.clinicaId);

    await prisma.usuario.update({
      where: { id: usuario.id },
      data: { online: false },
    });

    const assumidas = await prisma.conversa.findMany({
      where: {
        status: StatusConversa.EM_ATENDIMENTO,
        atendenteId: usuario.id,
      },
      select: { id: true, cliente: { select: { nome: true, telefone: true } } },
    });
    const sugeridas = await prisma.conversa.findMany({
      where: {
        status: StatusConversa.AGUARDANDO,
        atendenteSugeridoId: usuario.id,
      },
      select: { id: true },
    });

    for (const conversa of assumidas) {
      await this.devolverParaFila(
        prisma,
        usuario.clinicaId,
        conversa.id,
        `Conversa devolvida à fila: ${motivo}.`,
      );

      this.avisar(usuario.clinicaId, 'fila:conversa-liberada', {
        conversaId: conversa.id,
        motivo,
        nome: conversa.cliente.nome ?? conversa.cliente.telefone,
      });
    }

    for (const conversa of sugeridas) {
      await this.sugerirAtendente(usuario.clinicaId, conversa.id);
    }

    this.avisar(usuario.clinicaId, 'fila:presenca', {
      usuarioId: usuario.id,
      online: false,
    });

    return assumidas.length;
  }

  /**
   * Sugere a conversa para o atendente online com menos carga (ETP9). Sem
   * ninguem online, a conversa fica na fila sem sugestao — e a fila continua
   * visivel para quem entrar depois.
   */
  async sugerirAtendente(
    clinicaId: string,
    conversaId: string,
  ): Promise<string | undefined> {
    const prisma = this.prisma.paraClinica(clinicaId);
    const unidadeId = await this.unidades.unidadeDaConversa(
      clinicaId,
      conversaId,
    );

    // So quem atende a unidade da conversa entra na conta (Lote 5).
    const candidatos = (
      await prisma.usuario.findMany({
        where: {
          ativo: true,
          online: true,
          papel: { in: PAPEIS_DE_ATENDIMENTO },
        },
        select: { id: true, papel: true, unidadeIds: true },
      })
    ).filter((candidato) => atendeAUnidade(candidato, unidadeId));

    if (candidatos.length === 0) {
      await prisma.conversa.update({
        where: { id: conversaId },
        data: { atendenteSugeridoId: null, sugeridoEm: null },
      });

      return undefined;
    }

    const cargas = await Promise.all(
      candidatos.map(async (candidato) => ({
        usuarioId: candidato.id,
        carga: await prisma.conversa.count({
          where: {
            status: StatusConversa.EM_ATENDIMENTO,
            atendenteId: candidato.id,
          },
        }),
        sugestoes: await prisma.conversa.count({
          where: {
            status: StatusConversa.AGUARDANDO,
            atendenteSugeridoId: candidato.id,
            id: { not: conversaId },
          },
        }),
      })),
    );

    const escolhido = escolherAtendente(cargas);

    await prisma.conversa.update({
      where: { id: conversaId },
      data: {
        atendenteSugeridoId: escolhido ?? null,
        sugeridoEm: escolhido ? new Date() : null,
      },
    });

    return escolhido;
  }

  /**
   * Paciente que volta e sugerido a quem o atendeu (Lote 2, item 10).
   *
   * Aqui o atendente nao encerra conversa, e a auto-liberacao devolve a
   * conversa a fila 15 minutos depois da ultima resposta: quem volta dias
   * depois cai na mesma conversa, ja na fila, sugerida por carga para qualquer
   * um. Com a chave `retornoAoAtendente`, se a ultima resposta de atendente
   * respondeu o paciente (ele nao estava esperando) ha ate
   * `DIAS_DO_RETORNO` dias, e essa pessoa esta online, a sugestao vai para
   * ela. Continua sendo sugestao (ETP9): qualquer um ainda pode assumir.
   *
   * Devolve quem recebeu a sugestao, para o aviso ao paciente.
   */
  async sugerirNoRetorno(
    clinicaId: string,
    conversaId: string,
    mensagemAtualId: string | undefined,
    agora: Date = new Date(),
  ): Promise<{ id: string; nome: string } | undefined> {
    if (!(await this.recursos.ligado(clinicaId, 'retornoAoAtendente'))) {
      return undefined;
    }

    const prisma = this.prisma.paraClinica(clinicaId);
    const conversa = await prisma.conversa.findUnique({
      where: { id: conversaId },
      select: { status: true, atendenteId: true, unidadeId: true },
    });

    if (conversa?.status !== StatusConversa.AGUARDANDO || conversa.atendenteId) {
      return undefined;
    }

    const ultimaResposta = await prisma.mensagem.findFirst({
      where: {
        conversaId,
        remetente: RemetenteMensagem.ATENDENTE,
        usuarioId: { not: null },
      },
      orderBy: { enviadaEm: 'desc' },
      select: { usuarioId: true, enviadaEm: true },
    });

    const limite = new Date(
      agora.getTime() - DIAS_DO_RETORNO * 24 * 60 * 60 * 1000,
    );

    if (!ultimaResposta?.usuarioId || ultimaResposta.enviadaEm < limite) {
      return undefined;
    }

    // Se o paciente ja tinha escrito depois dessa resposta, ele estava
    // esperando, e nao voltando: a sugestao por carga continua valendo.
    const anteriorDoPaciente = await prisma.mensagem.findFirst({
      where: {
        conversaId,
        remetente: RemetenteMensagem.CLIENTE,
        ...(mensagemAtualId ? { id: { not: mensagemAtualId } } : {}),
      },
      orderBy: { enviadaEm: 'desc' },
      select: { enviadaEm: true },
    });

    if (
      anteriorDoPaciente &&
      anteriorDoPaciente.enviadaEm > ultimaResposta.enviadaEm
    ) {
      return undefined;
    }

    const atendente = await prisma.usuario.findFirst({
      where: {
        id: ultimaResposta.usuarioId,
        ativo: true,
        online: true,
        papel: { in: PAPEIS_DE_ATENDIMENTO },
      },
      select: { id: true, nome: true, papel: true, unidadeIds: true },
    });

    // Quem atendeu antes pode ter mudado de unidade desde entao (Lote 5).
    if (!atendente || !atendeAUnidade(atendente, conversa.unidadeId)) {
      return undefined;
    }

    await prisma.conversa.update({
      where: { id: conversaId },
      data: { atendenteSugeridoId: atendente.id, sugeridoEm: agora },
    });

    await this.registrarNota(
      prisma,
      clinicaId,
      conversaId,
      `Cliente voltou: conversa sugerida para ${atendente.nome}, que atendeu da última vez.`,
    );

    return { id: atendente.id, nome: atendente.nome };
  }

  /**
   * Auto-liberacao da ETP8: conversa assumida ha mais de 15 minutos sem resposta
   * do atendente volta para a fila. Roda para todas as clinicas, porque e uma
   * varredura de manutencao e nao uma requisicao de usuario.
   */
  async liberarInativas(agora: Date = new Date()): Promise<number> {
    const limite = new Date(agora.getTime() - MINUTOS_ATE_LIBERAR * 60 * 1000);

    // Cliente de manutencao, e nao o cru: a varredura roda para todas as
    // clinicas (o escopado nao serve), mas le `cliente.nome`, que e cifrado
    // pela ETP15 — sem a extension o nome sairia como `enc:v1:...` no aviso.
    const candidatas = await this.prisma.paraManutencao().conversa.findMany({
      where: {
        status: StatusConversa.EM_ATENDIMENTO,
        assumidaEm: { not: null, lt: limite },
      },
      select: {
        id: true,
        clinicaId: true,
        assumidaEm: true,
        ultimaRespostaAtendenteEm: true,
        cliente: { select: { nome: true, telefone: true } },
      },
    });

    let liberadas = 0;

    for (const conversa of candidatas) {
      const ultimoSinal =
        conversa.ultimaRespostaAtendenteEm ?? conversa.assumidaEm;

      if (!ultimoSinal || ultimoSinal >= limite) {
        continue;
      }

      const prisma = this.prisma.paraClinica(conversa.clinicaId);

      await this.devolverParaFila(
        prisma,
        conversa.clinicaId,
        conversa.id,
        `Conversa devolvida a fila automaticamente: ${MINUTOS_ATE_LIBERAR} minutos sem resposta do atendente.`,
      );

      this.avisar(conversa.clinicaId, 'fila:conversa-liberada', {
        conversaId: conversa.id,
        motivo: 'inatividade',
        nome: conversa.cliente.nome ?? conversa.cliente.telefone,
      });

      liberadas += 1;
    }

    if (liberadas > 0) {
      this.logger.warn(
        `${liberadas} conversa(s) devolvida(s) a fila por inatividade`,
      );
    }

    return liberadas;
  }

  private async devolverParaFila(
    prisma: PrismaEscopado,
    clinicaId: string,
    conversaId: string,
    nota: string,
  ): Promise<void> {
    await prisma.conversa.update({
      where: { id: conversaId },
      data: {
        status: StatusConversa.AGUARDANDO,
        atendenteId: null,
        assumidaEm: null,
        ultimaRespostaAtendenteEm: null,
      },
    });

    await this.registrarNota(prisma, clinicaId, conversaId, nota);
    await this.sugerirAtendente(clinicaId, conversaId);
  }

  /**
   * Nota interna no historico. Nunca vai para a Meta: fica com `status = INTERNA`
   * para nao entrar nas metricas de envio da ETP12.
   */
  private async registrarNota(
    prisma: PrismaEscopado,
    clinicaId: string,
    conversaId: string,
    texto: string,
  ): Promise<void> {
    await prisma.mensagem.create({
      data: {
        clinicaId,
        conversaId,
        remetente: RemetenteMensagem.SISTEMA,
        tipo: TipoMensagem.TEXTO,
        texto,
        statusEntrega: StatusEntrega.INTERNA,
      },
    });
  }

  private async buscar(prisma: PrismaEscopado, conversaId: string) {
    const conversa = await prisma.conversa.findUnique({
      where: { id: conversaId },
      include: COM_CLIENTE_E_UNIDADE,
    });

    if (!conversa) {
      throw new NotFoundException('Conversa nao encontrada');
    }

    return conversa;
  }

  private async emAtendimento(
    prisma: PrismaEscopado,
    conversaId: string,
  ): Promise<ConversaEmAtendimento> {
    const conversa = await this.buscar(prisma, conversaId);

    return {
      ...this.paraItem(conversa),
      assumidaEm: conversa.assumidaEm,
      ultimaRespostaAtendenteEm: conversa.ultimaRespostaAtendenteEm,
      minutosAteLiberar: minutosRestantes(conversa),
    };
  }

  private async naFila(
    prisma: PrismaEscopado,
    conversaId: string,
  ): Promise<ItemDaFila | undefined> {
    const conversa = await prisma.conversa.findUnique({
      where: { id: conversaId },
      include: COM_CLIENTE_E_UNIDADE,
    });

    return conversa ? this.paraItem(conversa) : undefined;
  }

  private paraItem(conversa: ConversaComCliente): ItemDaFila {
    return {
      conversaId: conversa.id,
      clienteId: conversa.clienteId,
      nome: conversa.cliente.nome,
      telefone: conversa.cliente.telefone,
      origem: conversa.cliente.origem,
      tratamento: conversa.cliente.tratamento,
      ultimaMensagemEm: conversa.ultimaMensagemEm,
      naoLidas: conversa.naoLidas,
      esperandoDesde:
        conversa.ultimaMensagemClienteEm ??
        conversa.ultimaMensagemEm ??
        conversa.criadoEm,
      atendenteSugeridoId: conversa.atendenteSugeridoId,
      unidade: conversa.unidade?.nome ?? null,
    };
  }

  private avisar(clinicaId: string, evento: string, dados: unknown): void {
    this.realtime.broadcastParaClinica(clinicaId, evento, dados);
  }
}

interface ConversaComCliente {
  id: string;
  clienteId: string;
  ultimaMensagemEm: Date | null;
  ultimaMensagemClienteEm: Date | null;
  criadoEm: Date;
  naoLidas: number;
  atendenteSugeridoId: string | null;
  assumidaEm?: Date | null;
  ultimaRespostaAtendenteEm?: Date | null;
  unidade?: { nome: string } | null;
  cliente: {
    nome: string | null;
    telefone: string;
    origem: string;
    tratamento: string | null;
  };
}

function minutosRestantes(conversa: {
  assumidaEm?: Date | null;
  ultimaRespostaAtendenteEm?: Date | null;
}): number {
  const base = conversa.ultimaRespostaAtendenteEm ?? conversa.assumidaEm;

  if (!base) {
    return MINUTOS_ATE_LIBERAR;
  }

  const decorridos = (Date.now() - base.getTime()) / 60000;

  return Math.max(0, Math.round(MINUTOS_ATE_LIBERAR - decorridos));
}
