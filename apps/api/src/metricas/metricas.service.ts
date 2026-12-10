import { Injectable } from '@nestjs/common';
import { RemetenteMensagem, StatusAgendamento } from '@prisma/client';
import { feriadosDaClinica } from '../atendimento/feriados';
import { horarioDaClinica, minutosUteisEntre } from '../atendimento/horario';
import { UsuarioAutenticado } from '../auth/auth.types';
import { MINUTOS_SEM_RESPOSTA } from '../automacoes/regras';
import { PrismaService } from '../prisma/prisma.service';
import { PrismaEscopado } from '../prisma/tenant';
import { cidadePeloTelefone } from './ddd';

export interface Periodo {
  de: Date;
  ate: Date;
}

export interface LinhaSimples {
  rotulo: string;
  total: number;
}

export interface LinhaDeCidade extends LinhaSimples {
  /** Quantos dessa linha vieram do DDD porque ninguem preencheu a cidade. */
  estimados: number;
}

export interface LinhaDeAtendente {
  usuarioId: string | null;
  nome: string;
  marcadas: number;
  compareceram: number;
  faltaram: number;
}

export interface LinhaDeDentista {
  dentistaId: string | null;
  nome: string;
  atendidas: number;
  faltas: number;
}

export interface LinhaDeCampanha {
  campanhaId: string;
  nome: string;
  leads: number;
  receita: number;
  investimento: number | null;
  /** (receita - investimento) / investimento. Null sem investimento informado. */
  roi: number | null;
}

export interface Metricas {
  periodo: { de: Date; ate: Date };
  leads: {
    recebidos: number;
    porCampanha: LinhaSimples[];
    porCidade: LinhaDeCidade[];
  };
  atendimento: {
    /** Conversas que sairam do bot e portanto precisavam de gente. */
    conversasComHumano: number;
    conversasRespondidas: number;
    /** 0 a 1, ou null quando nenhuma conversa pediu humano no periodo. */
    taxaDeResposta: number | null;
    /** Em minutos de expediente, desde que a conversa pediu gente (Lote 2). */
    tempoMedioPrimeiraRespostaMin: number | null;
    conversasNaMedia: number;
    /** Prazo da primeira resposta, em minutos de expediente (Lote 2). */
    prazoPrimeiraRespostaMin: number;
    respondidasNoPrazo: number;
    /**
     * Respondidas no prazo sobre as que ja tem desfecho: respondidas, mais as
     * sem resposta com o prazo vencido. Null sem nenhuma decidida.
     */
    taxaNoPrazo: number | null;
    /** Sem resposta e ainda dentro do prazo: fora da conta ate decidir. */
    aindaNoPrazo: number;
  };
  agenda: {
    agendamentos: number;
    compareceram: number;
    faltaram: number;
    cancelados: number;
    /** Comparecimento sobre o que ja teve desfecho (compareceu + faltou). */
    taxaDeComparecimento: number | null;
  };
  conversoes: {
    porAtendente: LinhaDeAtendente[];
    porDentista: LinhaDeDentista[];
  };
  /** Acumulado da campanha, nao do periodo — ver nota no metodo `campanhas`. */
  campanhas: LinhaDeCampanha[];
}

const SEM_CAMPANHA = 'Sem campanha';
const CIDADE_DESCONHECIDA = 'Não informada';

/**
 * Dashboard da ETP12.
 *
 * Cada indicador da etapa vira uma leitura agregada aqui. Tudo passa pelo
 * cliente escopado por clinica: um dashboard que vazasse numero de outra clinica
 * seria a pior forma possivel de descobrir uma falha de multi-tenant.
 *
 * Definicoes que a ETP12 nao fixou e esta fase precisou fixar estao nos
 * comentarios de cada metodo — sao elas que dizem o que o numero significa.
 */
@Injectable()
export class MetricasService {
  constructor(private readonly prisma: PrismaService) {}

  async painel(
    autor: UsuarioAutenticado,
    periodo: Periodo,
    agora: Date = new Date(),
  ): Promise<Metricas> {
    const prisma = this.prisma.paraClinica(autor.clinicaId);

    const [leads, atendimento, agenda, conversoes, campanhas] =
      await Promise.all([
        this.leads(prisma, periodo),
        this.atendimento(autor.clinicaId, prisma, periodo, agora),
        this.agenda(prisma, periodo),
        this.conversoes(prisma, periodo),
        this.campanhas(prisma),
      ]);

    return {
      periodo: { de: periodo.de, ate: periodo.ate },
      leads,
      atendimento,
      agenda,
      conversoes,
      campanhas,
    };
  }

  /**
   * Leads, atendimento e agenda de um periodo, sem os blocos de conversao e de
   * campanha: e o que o resumo do dia da supervisao (Lote 2) reaproveita, com
   * as mesmas definicoes do dashboard.
   */
  async doPeriodo(
    clinicaId: string,
    periodo: Periodo,
    agora: Date = new Date(),
  ): Promise<Pick<Metricas, 'leads' | 'atendimento' | 'agenda'>> {
    const prisma = this.prisma.paraClinica(clinicaId);

    const [leads, atendimento, agenda] = await Promise.all([
      this.leads(prisma, periodo),
      this.atendimento(clinicaId, prisma, periodo, agora),
      this.agenda(prisma, periodo),
    ]);

    return { leads, atendimento, agenda };
  }

  /**
   * "Leads recebidos", "por campanha" e "por cidade" (ETP12).
   *
   * Lead e o cliente criado no periodo — a mesma unidade que a ETP5 cria quando
   * um telefone novo fala com a clinica. A campanha e a de primeiro contato
   * (first touch), guardada no cliente desde a Fase 5.
   *
   * Quem veio de outra plataforma (Lote 10) nao entra: nao chegou por aqui, e
   * a importacao de uma base de 3 mil contatos viraria 3 mil leads no mes.
   */
  private async leads(
    prisma: PrismaEscopado,
    periodo: Periodo,
  ): Promise<Metricas['leads']> {
    const where = {
      criadoEm: { gte: periodo.de, lte: periodo.ate },
      importacaoId: null,
    };

    const [recebidos, porCampanhaId, clientes, campanhas] = await Promise.all([
      prisma.cliente.count({ where }),
      prisma.cliente.groupBy({
        by: ['campanhaId'],
        where,
        _count: { _all: true },
      }),
      prisma.cliente.findMany({
        where,
        select: { cidade: true, telefone: true },
      }),
      prisma.campanha.findMany({ select: { id: true, nome: true } }),
    ]);

    const nomeDaCampanha = new Map(campanhas.map((c) => [c.id, c.nome]));

    const porCampanha = porCampanhaId
      .map((linha) => ({
        rotulo: linha.campanhaId
          ? (nomeDaCampanha.get(linha.campanhaId) ?? SEM_CAMPANHA)
          : SEM_CAMPANHA,
        total: linha._count._all,
      }))
      .sort((a, b) => b.total - a.total);

    // Agregacao da cidade em memoria porque o valor depende de um fallback que o
    // banco nao conhece: cidade informada vence, DDD entra so quando falta.
    const porCidadeMapa = new Map<string, LinhaDeCidade>();

    for (const cliente of clientes) {
      const informada = cliente.cidade?.trim();
      const estimada = informada ? null : cidadePeloTelefone(cliente.telefone);
      const rotulo = informada || estimada || CIDADE_DESCONHECIDA;

      const linha = porCidadeMapa.get(rotulo) ?? {
        rotulo,
        total: 0,
        estimados: 0,
      };

      linha.total += 1;
      if (!informada && estimada) linha.estimados += 1;

      porCidadeMapa.set(rotulo, linha);
    }

    return {
      recebidos,
      porCampanha,
      porCidade: [...porCidadeMapa.values()].sort((a, b) => b.total - a.total),
    };
  }

  /**
   * "Taxa de resposta", "tempo medio de primeira resposta" (ETP12) e
   * "respondidas no prazo" (Lote 2).
   *
   * Todas contam so a resposta do **atendente**: o bot responde em segundos e
   * responde sempre, entao incluir a triagem transformaria as metricas em
   * ruido que esconderia exatamente o problema que elas existem para mostrar.
   *
   * Desde o Lote 2 o relogio parte de `escaladaEm` (quando a conversa pediu
   * gente) e conta so minutos de expediente: antes partia do nascimento da
   * conversa, somando o tempo da triagem, e contava a noite inteira de quem
   * escreveu as 17:55. O denominador sao as conversas que pediram gente no
   * periodo; as que o bot encerrou sozinho (recusa e, antes do Lote 5, fora
   * do horario) nunca pediram, e antes entravam como "sem resposta".
   */
  private async atendimento(
    clinicaId: string,
    prisma: PrismaEscopado,
    periodo: Periodo,
    agora: Date,
  ): Promise<Metricas['atendimento']> {
    const prazo = MINUTOS_SEM_RESPOSTA;
    const conversas = await prisma.conversa.findMany({
      where: { escaladaEm: { gte: periodo.de, lte: periodo.ate } },
      select: { id: true, escaladaEm: true },
    });

    if (conversas.length === 0) {
      return {
        conversasComHumano: 0,
        conversasRespondidas: 0,
        taxaDeResposta: null,
        tempoMedioPrimeiraRespostaMin: null,
        conversasNaMedia: 0,
        prazoPrimeiraRespostaMin: prazo,
        respondidasNoPrazo: 0,
        taxaNoPrazo: null,
        aindaNoPrazo: 0,
      };
    }

    const clinica = await this.prisma.clinica.findUnique({
      where: { id: clinicaId },
      select: { horarioAtendimento: true, fusoHorario: true, feriados: true },
    });
    const horario = horarioDaClinica(clinica?.horarioAtendimento);
    const feriados = feriadosDaClinica(clinica?.feriados);
    const uteis = (de: Date, ate: Date, teto?: number) =>
      minutosUteisEntre(
        de,
        ate,
        horario,
        clinica?.fusoHorario ?? undefined,
        feriados,
        teto,
      );

    const primeiras = await prisma.mensagem.groupBy({
      by: ['conversaId'],
      where: {
        remetente: RemetenteMensagem.ATENDENTE,
        conversaId: { in: conversas.map((c) => c.id) },
      },
      _min: { enviadaEm: true },
    });

    const primeiraDe = new Map(
      primeiras.map((linha) => [linha.conversaId, linha._min.enviadaEm]),
    );
    const esperas: number[] = [];
    let respondidasNoPrazo = 0;
    let vencidasSemResposta = 0;
    let aindaNoPrazo = 0;

    for (const conversa of conversas) {
      if (!conversa.escaladaEm) continue;

      const primeira = primeiraDe.get(conversa.id);

      if (primeira) {
        // Resposta anterior a escalada (atendente que assumiu ainda no bot)
        // conta como zero: `minutosUteisEntre` ja devolve zero.
        const minutos = uteis(conversa.escaladaEm, primeira);

        esperas.push(minutos);
        if (minutos <= prazo) respondidasNoPrazo += 1;
        continue;
      }

      // Sem resposta: so entra na conta quando o prazo ja venceu. Antes disso
      // ainda pode ser respondida a tempo, e conta-la como atraso seria injusto.
      if (uteis(conversa.escaladaEm, agora, prazo + 1) > prazo) {
        vencidasSemResposta += 1;
      } else {
        aindaNoPrazo += 1;
      }
    }

    const media =
      esperas.length > 0
        ? esperas.reduce((soma, valor) => soma + valor, 0) / esperas.length
        : null;
    const decididas = esperas.length + vencidasSemResposta;

    return {
      conversasComHumano: conversas.length,
      conversasRespondidas: primeiras.length,
      taxaDeResposta: primeiras.length / conversas.length,
      tempoMedioPrimeiraRespostaMin:
        media === null ? null : Math.round(media * 10) / 10,
      conversasNaMedia: esperas.length,
      prazoPrimeiraRespostaMin: prazo,
      respondidasNoPrazo,
      taxaNoPrazo: decididas > 0 ? respondidasNoPrazo / decididas : null,
      aindaNoPrazo,
    };
  }

  /**
   * "Agendamentos", "comparecimento" e "faltas" (ETP12).
   *
   * O periodo filtra pelo horario da consulta (`inicio_em`), e nao pela data em
   * que ela foi marcada: a pergunta da clinica e "quantos pacientes vieram esta
   * semana", nao "quantas consultas foram marcadas esta semana".
   */
  private async agenda(
    prisma: PrismaEscopado,
    periodo: Periodo,
  ): Promise<Metricas['agenda']> {
    const porStatus = await prisma.agendamento.groupBy({
      by: ['status'],
      where: { inicioEm: { gte: periodo.de, lte: periodo.ate } },
      _count: { _all: true },
    });

    const contar = (status: StatusAgendamento): number =>
      porStatus.find((linha) => linha.status === status)?._count._all ?? 0;

    const compareceram = contar(StatusAgendamento.ATENDIDO);
    const faltaram = contar(StatusAgendamento.FALTOU);
    const decididas = compareceram + faltaram;

    return {
      agendamentos: porStatus.reduce(
        (soma, linha) => soma + linha._count._all,
        0,
      ),
      compareceram,
      faltaram,
      cancelados: contar(StatusAgendamento.CANCELADO),
      // Denominador e o que ja teve desfecho: consulta de amanha ainda nao
      // faltou, e conta-la derrubaria a taxa sem que nada tivesse acontecido.
      taxaDeComparecimento: decididas > 0 ? compareceram / decididas : null,
    };
  }

  /**
   * "Conversoes por atendente" e "por dentista" (ETP12).
   *
   * Conversao aqui e paciente que **compareceu**, nao consulta marcada: marcar e
   * promessa, comparecer e resultado. Por isso o atendente aparece com as duas
   * colunas — marcou 12, vieram 9 diz mais do que qualquer uma sozinha.
   */
  private async conversoes(
    prisma: PrismaEscopado,
    periodo: Periodo,
  ): Promise<Metricas['conversoes']> {
    const where = { inicioEm: { gte: periodo.de, lte: periodo.ate } };

    const [porAtendente, porDentista, usuarios, dentistas] = await Promise.all([
      prisma.agendamento.groupBy({
        by: ['criadoPorId', 'status'],
        where,
        _count: { _all: true },
      }),
      prisma.agendamento.groupBy({
        by: ['dentistaId', 'status'],
        where,
        _count: { _all: true },
      }),
      prisma.usuario.findMany({ select: { id: true, nome: true } }),
      prisma.dentista.findMany({ select: { id: true, nome: true } }),
    ]);

    const nomeDoUsuario = new Map(usuarios.map((u) => [u.id, u.nome]));
    const nomeDoDentista = new Map(dentistas.map((d) => [d.id, d.nome]));

    const atendentes = new Map<string, LinhaDeAtendente>();

    for (const linha of porAtendente) {
      const chave = linha.criadoPorId ?? '';
      const atual = atendentes.get(chave) ?? {
        usuarioId: linha.criadoPorId,
        nome: linha.criadoPorId
          ? (nomeDoUsuario.get(linha.criadoPorId) ?? 'Usuário removido')
          : 'Sem atendente',
        marcadas: 0,
        compareceram: 0,
        faltaram: 0,
      };

      atual.marcadas += linha._count._all;
      if (linha.status === StatusAgendamento.ATENDIDO) {
        atual.compareceram += linha._count._all;
      }
      if (linha.status === StatusAgendamento.FALTOU) {
        atual.faltaram += linha._count._all;
      }

      atendentes.set(chave, atual);
    }

    const dentistasLinhas = new Map<string, LinhaDeDentista>();

    for (const linha of porDentista) {
      const chave = linha.dentistaId ?? '';
      const atual = dentistasLinhas.get(chave) ?? {
        dentistaId: linha.dentistaId,
        nome: linha.dentistaId
          ? (nomeDoDentista.get(linha.dentistaId) ?? 'Profissional removido')
          : 'Sem profissional definido',
        atendidas: 0,
        faltas: 0,
      };

      if (linha.status === StatusAgendamento.ATENDIDO) {
        atual.atendidas += linha._count._all;
      }
      if (linha.status === StatusAgendamento.FALTOU) {
        atual.faltas += linha._count._all;
      }

      dentistasLinhas.set(chave, atual);
    }

    return {
      porAtendente: [...atendentes.values()].sort(
        (a, b) => b.compareceram - a.compareceram || b.marcadas - a.marcadas,
      ),
      porDentista: [...dentistasLinhas.values()].sort(
        (a, b) => b.atendidas - a.atendidas,
      ),
    };
  }

  /**
   * "Receita por campanha" e "ROI das campanhas" (ETP12).
   *
   * Este bloco ignora o filtro de periodo de proposito. O investimento que a
   * clinica registra e o total ja gasto na campanha, e comparar o gasto de meses
   * com a receita de uma semana daria um ROI negativo que nao significa nada.
   * Registrar gasto por dia exigiria a API de Insights da Meta, que a ETP10 nao
   * pediu; enquanto isso, acumulado contra acumulado e a comparacao honesta.
   *
   * Receita conta so consulta ATENDIDO com valor informado: consulta marcada e
   * dinheiro que a clinica ainda nao viu.
   */
  private async campanhas(
    prisma: PrismaEscopado,
  ): Promise<Metricas['campanhas']> {
    const [campanhas, atendidas] = await Promise.all([
      prisma.campanha.findMany({
        select: {
          id: true,
          nome: true,
          investimento: true,
          _count: { select: { clientes: true } },
        },
      }),
      prisma.agendamento.findMany({
        where: { status: StatusAgendamento.ATENDIDO, valor: { not: null } },
        select: { valor: true, cliente: { select: { campanhaId: true } } },
      }),
    ]);

    const receitaPorCampanha = new Map<string, number>();

    for (const consulta of atendidas) {
      const campanhaId = consulta.cliente.campanhaId;

      if (!campanhaId || consulta.valor === null) continue;

      receitaPorCampanha.set(
        campanhaId,
        (receitaPorCampanha.get(campanhaId) ?? 0) + Number(consulta.valor),
      );
    }

    return campanhas
      .map((campanha) => {
        const receita =
          Math.round((receitaPorCampanha.get(campanha.id) ?? 0) * 100) / 100;
        const investimento =
          campanha.investimento === null ? null : Number(campanha.investimento);

        return {
          campanhaId: campanha.id,
          nome: campanha.nome,
          leads: campanha._count.clientes,
          receita,
          investimento,
          roi:
            investimento && investimento > 0
              ? Math.round(((receita - investimento) / investimento) * 1000) /
                1000
              : null,
        };
      })
      .sort((a, b) => b.receita - a.receita || b.leads - a.leads);
  }
}
