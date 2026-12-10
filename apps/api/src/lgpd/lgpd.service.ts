import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, StatusAgendamento } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { LgpdConfig } from '../config/configuration';
import { cidadePeloTelefone } from '../metricas/ddd';
import { MidiaService } from '../midia/midia.service';
import { PrismaService } from '../prisma/prisma.service';
import { cortesDeRetencao, telefoneAnonimo } from './retencao';

export type MotivoDaAnonimizacao =
  | 'PEDIDO_DO_TITULAR'
  | 'RETENCAO_LEAD'
  | 'RETENCAO_PACIENTE'
  | 'CONSENTIMENTO_RECUSADO';

export interface ResultadoDaVarreduraLgpd {
  executadoEm: Date;
  anonimizados: Record<MotivoDaAnonimizacao, number>;
  acessosEncerrados: number;
}

/** Quanto a varredura processa por rodada, para nao segurar o banco. */
const LOTE = 200;

/**
 * Retencao, anonimizacao e direito ao esquecimento (ETP15).
 *
 * O que a anonimizacao faz, e por que faz assim:
 *   - **cliente**: nome, e-mail, idade, tratamento e observacoes viram nulos; o
 *     telefone vira um pseudonimo que preserva so o DDD. Antes disso, a cidade e
 *     preenchida com a estimativa por DDD se ainda estiver vazia — assim o
 *     "leads por cidade" da ETP12 nao muda de valor depois da anonimizacao.
 *   - **mensagens**: o texto, a transcricao do audio (Lote 3) e os metadados
 *     de midia sao apagados. E o conteudo mais sensivel do sistema, e nenhuma
 *     metrica depende dele — as da ETP12 usam remetente e horario, que ficam.
 *   - **sugestoes do assistente** (Lote 3): apagadas. Repetem o assunto do
 *     paciente e a resposta da equipe, e so servem para comparar.
 *   - **agendamentos**: procedimento e observacao sao apagados; data, status e
 *     valor ficam, porque sao o que sustenta comparecimento e receita.
 *
 * A linha do cliente sobrevive vazia, com `anonimizado_em` preenchido. Ver a
 * justificativa em `retencao.ts`.
 */
@Injectable()
export class LgpdService {
  private readonly logger = new Logger(LgpdService.name);
  private readonly config: LgpdConfig;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly midia: MidiaService,
    config: ConfigService,
  ) {
    this.config = config.getOrThrow<LgpdConfig>('lgpd');
  }

  /**
   * Direito ao esquecimento: pedido do proprio titular, atendido na hora.
   * Auditado com o motivo, porque apagar dado de paciente e exatamente o tipo de
   * acao que precisa ter dono e data.
   */
  async esquecerCliente(
    clinicaId: string,
    clienteId: string,
    autor: { id: string; email: string },
    motivo: string,
  ): Promise<{ clienteId: string; anonimizadoEm: Date }> {
    const cliente = await this.prisma
      .paraClinica(clinicaId)
      .cliente.findUnique({ where: { id: clienteId } });

    if (!cliente) {
      throw new NotFoundException('Cliente nao encontrado');
    }

    if (cliente.anonimizadoEm) {
      return {
        clienteId,
        anonimizadoEm: cliente.anonimizadoEm,
      };
    }

    const anonimizadoEm = await this.anonimizar(
      clinicaId,
      clienteId,
      'PEDIDO_DO_TITULAR',
    );

    await this.auditoria.registrar({
      clinicaId,
      usuarioId: autor.id,
      usuarioEmail: autor.email,
      acao: 'LGPD exclusao a pedido do titular',
      recurso: 'cliente',
      recursoId: clienteId,
      statusHttp: 200,
      detalhes: { motivo },
    });

    return { clienteId, anonimizadoEm };
  }

  /**
   * Varredura da politica de retencao. Roda periodicamente e tambem sob demanda
   * (`POST /api/lgpd/executar`), pelo mesmo motivo da Fase 7: operar e testar
   * sem esperar o relogio.
   */
  async executarRetencao(agora: Date = new Date()): Promise<ResultadoDaVarreduraLgpd> {
    const cortes = cortesDeRetencao(agora, {
      leadMeses: this.config.retencaoLeadMeses,
      pacienteMeses: this.config.retencaoPacienteMeses,
      recusaDias: this.config.retencaoRecusaDias,
    });

    const anonimizados: Record<MotivoDaAnonimizacao, number> = {
      PEDIDO_DO_TITULAR: 0,
      RETENCAO_LEAD: 0,
      RETENCAO_PACIENTE: 0,
      CONSENTIMENTO_RECUSADO: 0,
    };

    const clinicas = await this.prisma.clinica.findMany({
      where: { ativa: true },
      select: { id: true },
    });

    for (const clinica of clinicas) {
      const prisma = this.prisma.paraClinica(clinica.id);

      const grupos: Array<{
        motivo: MotivoDaAnonimizacao;
        where: Prisma.ClienteWhereInput;
      }> = [
        {
          motivo: 'CONSENTIMENTO_RECUSADO',
          where: {
            anonimizadoEm: null,
            consentimentoEm: null,
            consentimentoRecusadoEm: { lt: cortes.recusa },
          },
        },
        {
          // Lead: nunca compareceu a uma consulta. E o que o separa de paciente,
          // e o motivo de o prazo dele ser o mais curto dos dois.
          motivo: 'RETENCAO_LEAD',
          where: {
            anonimizadoEm: null,
            criadoEm: { lt: cortes.lead },
            agendamentos: { none: { status: StatusAgendamento.ATENDIDO } },
            conversas: { none: { ultimaMensagemEm: { gt: cortes.lead } } },
            // Importado de outra plataforma (Lote 10): o ultimo contato de la
            // tambem e interacao.
            OR: [
              { contatoAnteriorEm: null },
              { contatoAnteriorEm: { lte: cortes.lead } },
            ],
          },
        },
        {
          motivo: 'RETENCAO_PACIENTE',
          where: {
            anonimizadoEm: null,
            criadoEm: { lt: cortes.paciente },
            agendamentos: { some: { status: StatusAgendamento.ATENDIDO } },
            conversas: { none: { ultimaMensagemEm: { gt: cortes.paciente } } },
            OR: [
              { contatoAnteriorEm: null },
              { contatoAnteriorEm: { lte: cortes.paciente } },
            ],
          },
        },
      ];

      for (const grupo of grupos) {
        const alvos = await prisma.cliente.findMany({
          where: grupo.where,
          select: { id: true },
          take: LOTE,
        });

        for (const alvo of alvos) {
          await this.anonimizar(clinica.id, alvo.id, grupo.motivo, agora);
          anonimizados[grupo.motivo] += 1;
        }
      }
    }

    const acessosEncerrados = await this.encerrarAcessosVencidos(agora);
    const total = Object.values(anonimizados).reduce((a, b) => a + b, 0);

    if (total > 0 || acessosEncerrados > 0) {
      this.logger.log(
        `Retencao: ${total} cadastro(s) anonimizado(s), ${acessosEncerrados} acesso(s) de manutencao encerrado(s)`,
      );
    }

    return { executadoEm: agora, anonimizados, acessosEncerrados };
  }

  /** Encerra concessoes de manutencao vencidas e derruba as sessoes delas. */
  async encerrarAcessosVencidos(agora: Date = new Date()): Promise<number> {
    const vencidos = await this.prisma.acessoManutencao.findMany({
      where: { encerradoEm: null, expiraEm: { lte: agora } },
      select: { id: true, usuarioId: true, clinicaId: true, motivo: true },
    });

    for (const acesso of vencidos) {
      await this.prisma.$transaction([
        this.prisma.acessoManutencao.update({
          where: { id: acesso.id },
          data: { encerradoEm: agora },
        }),
        this.prisma.usuario.update({
          where: { id: acesso.usuarioId },
          data: { ativo: false },
        }),
        this.prisma.refreshToken.updateMany({
          where: { usuarioId: acesso.usuarioId, revogadoEm: null },
          data: { revogadoEm: agora },
        }),
      ]);

      await this.auditoria.registrar({
        clinicaId: acesso.clinicaId,
        acao: 'Acesso de manutencao expirado',
        recurso: 'acesso-manutencao',
        recursoId: acesso.id,
        statusHttp: 200,
        manutencao: true,
        detalhes: { motivo: acesso.motivo },
      });
    }

    return vencidos.length;
  }

  /** Apaga os dados pessoais do cliente e de tudo que pende dele. */
  async anonimizar(
    clinicaId: string,
    clienteId: string,
    motivo: MotivoDaAnonimizacao,
    agora: Date = new Date(),
  ): Promise<Date> {
    const prisma = this.prisma.paraClinica(clinicaId);
    const cliente = await prisma.cliente.findUniqueOrThrow({
      where: { id: clienteId },
    });

    const cidade = cliente.cidade ?? cidadePeloTelefone(cliente.telefone);

    // Os arquivos saem do disco ANTES das colunas: depois de limpar
    // `arquivo_url` nao haveria mais como encontra-los, e a anonimizacao
    // deixaria a foto do paciente no servidor (Fase 15).
    const arquivosApagados = await this.midia.apagarDoCliente(
      clinicaId,
      clienteId,
    );

    await prisma.$transaction([
      // Sugestao do assistente (Lote 3) repete o assunto do paciente e a
      // resposta da equipe: sai inteira, junto com o texto das mensagens.
      prisma.sugestaoDoAssistente.deleteMany({
        where: { conversa: { clienteId } },
      }),
      // Historico trazido de outra plataforma (Lote 10): so tem valor como
      // conversa, entao sai inteiro.
      prisma.mensagemImportada.deleteMany({ where: { clienteId } }),
      prisma.mensagem.updateMany({
        where: { conversa: { clienteId } },
        data: {
          texto: null,
          transcricao: null,
          arquivoId: null,
          arquivoUrl: null,
          arquivoNome: null,
        },
      }),
      prisma.agendamento.updateMany({
        where: { clienteId },
        data: { procedimento: null, observacao: null },
      }),
      prisma.cliente.update({
        where: { id: clienteId },
        data: {
          nome: null,
          email: null,
          idade: null,
          tratamento: null,
          observacoes: null,
          cidade,
          telefone: telefoneAnonimo(
            cliente.telefone,
            randomBytes(6).toString('hex'),
          ),
          anonimizadoEm: agora,
        },
      }),
    ]);

    this.logger.log(
      `Cliente ${clienteId} anonimizado (${motivo}), ${arquivosApagados} arquivo(s) apagado(s)`,
    );

    return agora;
  }

  /** Numeros da politica, para a tela de LGPD do painel. */
  async situacao(clinicaId: string) {
    const prisma = this.prisma.paraClinica(clinicaId);
    const [total, anonimizados, semConsentimento, recusaram] = await Promise.all([
      prisma.cliente.count(),
      prisma.cliente.count({ where: { anonimizadoEm: { not: null } } }),
      prisma.cliente.count({
        where: { anonimizadoEm: null, consentimentoEm: null },
      }),
      prisma.cliente.count({
        where: { anonimizadoEm: null, consentimentoRecusadoEm: { not: null } },
      }),
    ]);

    return {
      total,
      anonimizados,
      semConsentimento,
      recusaram,
      prazos: {
        leadMeses: this.config.retencaoLeadMeses,
        pacienteMeses: this.config.retencaoPacienteMeses,
        recusaDias: this.config.retencaoRecusaDias,
      },
    };
  }
}
