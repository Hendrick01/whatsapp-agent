import { ConfigService } from '@nestjs/config';
import {
  RemetenteMensagem,
  StatusAgendamento,
  StatusAprovacaoMeta,
  StatusConversa,
  StatusEntrega,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { RecursosService } from '../recursos/recursos.service';
import { EnvioService } from '../whatsapp/envio.service';
import { AutomacoesService } from './automacoes.service';
import { primeiroNome, REGRAS } from './regras';

const CLINICA = 'clinica-1';
const AGORA = new Date('2026-08-18T15:00:00.000Z');

const cliente = {
  id: 'cliente-1',
  nome: 'Marina Alves',
  telefone: '5511970000101',
};

function conversaParada(parcial: Record<string, unknown> = {}) {
  return {
    id: 'conversa-1',
    clinicaId: CLINICA,
    // Terca 11:45 em Sao Paulo; AGORA e 12:00.
    esperaDesde: new Date('2026-08-18T14:45:00.000Z'),
    alertaSemRespostaEm: null,
    cliente: { nome: cliente.nome, telefone: cliente.telefone },
    ...parcial,
  };
}

/**
 * Como a linha sai do Postgres quando lida **sem** a extension de cifragem: o
 * `nome` vem no formato `enc:v1:...` da ETP15. Usada so pelo cliente cru dos
 * mocks, para que ler pelo lugar errado apareca como teste vermelho.
 */
function cifrada<T extends { cliente: { nome: string | null } }>(linha: T): T {
  return {
    ...linha,
    cliente: { ...linha.cliente, nome: `enc:v1:AAAA.BBBB.CCCC` },
  };
}

function consulta(parcial: Record<string, unknown> = {}) {
  return {
    id: 'agendamento-1',
    clinicaId: CLINICA,
    clienteId: cliente.id,
    inicioEm: new Date('2026-08-19T13:00:00.000Z'),
    status: StatusAgendamento.AGENDADO,
    lembreteEnviadoEm: null,
    followupFaltaEm: null,
    pesquisaEnviadaEm: null,
    cliente,
    clinica: { nome: 'Clinica Modelo' },
    ...parcial,
  };
}

describe('AutomacoesService', () => {
  const conversaEscopada = {
    update: jest.fn(),
    updateMany: jest.fn(),
    findFirst: jest.fn(),
  };
  const agendamentoEscopado = { update: jest.fn() };
  const clienteEscopado = { updateMany: jest.fn() };
  const templateMensagem = { findUnique: jest.fn() };
  const mensagem = { create: jest.fn() };
  const escopado = {
    conversa: conversaEscopada,
    agendamento: agendamentoEscopado,
    cliente: clienteEscopado,
    templateMensagem,
    mensagem,
  };
  // A varredura le pelo cliente de manutencao, que decifra os campos da ETP15.
  // O cliente cru (`prisma.conversa` / `prisma.agendamento`) fica aqui de
  // proposito devolvendo texto cifrado: se alguem voltar a ler por ele, o nome
  // do paciente vira `enc:v1:...` no parametro do template — e os testes
  // acusam, em vez de o paciente receber a mensagem paga com o nome ilegivel.
  const manutencao = {
    conversa: { findMany: jest.fn() },
    agendamento: { findMany: jest.fn() },
    cliente: { findMany: jest.fn() },
  };
  const prisma = {
    paraClinica: jest.fn(() => escopado),
    paraManutencao: jest.fn(() => manutencao),
    conversa: { findMany: jest.fn(async () => [cifrada(conversaParada())]) },
    agendamento: { findMany: jest.fn(async () => [cifrada(consulta())]) },
    clinica: { findUnique: jest.fn() },
  };
  const envio = { enviarTemplate: jest.fn() };
  const realtime = { broadcastParaClinica: jest.fn() };
  const config = { get: jest.fn() };
  const recursos = { clinicasSem: jest.fn() };

  let service: AutomacoesService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.paraClinica.mockReturnValue(escopado);
    prisma.paraManutencao.mockReturnValue(manutencao);
    manutencao.conversa.findMany.mockResolvedValue([]);
    manutencao.agendamento.findMany.mockResolvedValue([]);
    manutencao.cliente.findMany.mockResolvedValue([]);
    clienteEscopado.updateMany.mockResolvedValue({ count: 1 });
    conversaEscopada.update.mockResolvedValue({});
    conversaEscopada.updateMany.mockResolvedValue({ count: 1 });
    // Horario padrao (seg-sex 08-18, sab 08-12), Sao Paulo.
    prisma.clinica.findUnique.mockResolvedValue({
      horarioAtendimento: null,
      fusoHorario: 'America/Sao_Paulo',
      feriados: null,
    });
    conversaEscopada.findFirst.mockResolvedValue({ id: 'conversa-1' });
    agendamentoEscopado.update.mockResolvedValue({});
    mensagem.create.mockResolvedValue({ id: 'nota-1' });
    templateMensagem.findUnique.mockResolvedValue({
      nome: 'lembrete_consulta',
      metaTemplateName: 'lembrete_consulta_v2',
      idioma: 'pt_BR',
      status: StatusAprovacaoMeta.APROVADO,
    });
    envio.enviarTemplate.mockResolvedValue({
      waMessageId: 'wamid.X',
      simulado: true,
    });
    config.get.mockReturnValue('true');
    recursos.clinicasSem.mockResolvedValue([]);

    service = new AutomacoesService(
      prisma as unknown as PrismaService,
      envio as unknown as EnvioService,
      realtime as unknown as RealtimeGateway,
      config as unknown as ConfigService,
      recursos as unknown as RecursosService,
    );
  });

  describe('aviso de conversa sem resposta', () => {
    const parada = conversaParada();

    it('avisa a equipe e marca a conversa para nao repetir', async () => {
      manutencao.conversa.findMany.mockResolvedValue([parada]);

      const resultado = await service.executar(AGORA);

      expect(resultado.AVISO_SEM_RESPOSTA).toBe(1);
      expect(realtime.broadcastParaClinica).toHaveBeenCalledWith(
        CLINICA,
        'automacao:alerta',
        expect.objectContaining({
          regra: 'AVISO_SEM_RESPOSTA',
          conversaId: 'conversa-1',
          esperaMin: 15,
        }),
      );
      // Confere que a espera e a mesma e marca no mesmo comando.
      expect(conversaEscopada.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'conversa-1',
          status: {
            in: [StatusConversa.AGUARDANDO, StatusConversa.EM_ATENDIMENTO],
          },
          esperaDesde: parada.esperaDesde,
          alertaSemRespostaEm: null,
        },
        data: { alertaSemRespostaEm: AGORA },
      });
    });

    it('segundo degrau: com a equipe ja avisada, aos 30 min avisa a supervisao (Lote 2)', async () => {
      manutencao.conversa.findMany.mockResolvedValue([
        conversaParada({
          esperaDesde: new Date('2026-08-18T14:25:00.000Z'), // 11:25
          alertaSemRespostaEm: new Date('2026-08-18T14:35:00.000Z'),
        }),
      ]);

      const resultado = await service.executar(AGORA);

      expect(resultado.AVISO_SUPERVISAO).toBe(1);
      expect(resultado.AVISO_SEM_RESPOSTA).toBe(0);
      expect(conversaEscopada.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ alertaSupervisaoEm: null }),
          data: { alertaSupervisaoEm: AGORA },
        }),
      );
      expect(realtime.broadcastParaClinica).toHaveBeenCalledWith(
        CLINICA,
        'automacao:alerta',
        expect.objectContaining({ regra: 'AVISO_SUPERVISAO', esperaMin: 35 }),
      );
      expect(mensagem.create.mock.calls[0][0].data.texto).toContain(
        'Supervisao avisada',
      );
    });

    it('equipe ja avisada e menos de 30 min: espera em silencio', async () => {
      manutencao.conversa.findMany.mockResolvedValue([
        conversaParada({ alertaSemRespostaEm: new Date('2026-08-18T14:55:00.000Z') }),
      ]);

      const resultado = await service.executar(AGORA);

      expect(resultado.AVISO_SUPERVISAO).toBe(0);
      expect(conversaEscopada.updateMany).not.toHaveBeenCalled();
    });

    it('a noite nao conta: escreveu as 20h, as 08:05 sao 5 min de espera', async () => {
      manutencao.conversa.findMany.mockResolvedValue([
        conversaParada({ esperaDesde: new Date('2026-08-17T23:00:00.000Z') }),
      ]);

      const resultado = await service.executar(
        new Date('2026-08-18T11:05:00.000Z'),
      );

      expect(resultado.AVISO_SEM_RESPOSTA).toBe(0);
      expect(realtime.broadcastParaClinica).not.toHaveBeenCalled();
    });

    it('respondida entre a leitura e o aviso: ninguem e avisado', async () => {
      manutencao.conversa.findMany.mockResolvedValue([parada]);
      conversaEscopada.updateMany.mockResolvedValue({ count: 0 });

      const resultado = await service.executar(AGORA);

      expect(resultado.AVISO_SEM_RESPOSTA).toBe(0);
      expect(realtime.broadcastParaClinica).not.toHaveBeenCalled();
      expect(mensagem.create).not.toHaveBeenCalled();
    });

    it('e alerta interno: nao gasta template nem fala com o paciente', async () => {
      manutencao.conversa.findMany.mockResolvedValue([parada]);

      await service.executar(AGORA);

      expect(envio.enviarTemplate).not.toHaveBeenCalled();
      expect(mensagem.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            remetente: RemetenteMensagem.SISTEMA,
            statusEntrega: StatusEntrega.INTERNA,
          }),
        }),
      );
    });

    it('so olha quem esta esperando e ainda nao chegou a supervisao', async () => {
      await service.executar(AGORA);

      expect(manutencao.conversa.findMany.mock.calls[0][0].where).toMatchObject({
        status: {
          in: [StatusConversa.AGUARDANDO, StatusConversa.EM_ATENDIMENTO],
        },
        esperaDesde: { not: null },
        alertaSupervisaoEm: null,
      });
    });
  });

  describe('orcamento para retomar (Lote 2)', () => {
    // AGORA e terca 12:00 em Sao Paulo, com a clinica aberta.
    const emOrcamento = (parcial: Record<string, unknown> = {}) => ({
      id: 'cliente-1',
      clinicaId: CLINICA,
      nome: 'Marina Alves',
      telefone: '5511970000101',
      retomarEm: new Date('2026-08-18T00:00:00.000Z'),
      conversas: [{ id: 'conversa-1' }],
      ...parcial,
    });

    it('no dia combinado, avisa a equipe e deixa nota na conversa', async () => {
      manutencao.cliente.findMany.mockResolvedValue([emOrcamento()]);

      const resultado = await service.executar(AGORA);

      expect(resultado.RETOMAR_ORCAMENTO).toBe(1);
      expect(clienteEscopado.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'cliente-1',
          statusFunil: 'ORCAMENTO',
          retomarEm: new Date('2026-08-18T00:00:00.000Z'),
          retomarLembradoEm: null,
        },
        data: { retomarLembradoEm: AGORA },
      });
      expect(mensagem.create.mock.calls[0][0].data).toMatchObject({
        conversaId: 'conversa-1',
        statusEntrega: StatusEntrega.INTERNA,
        texto:
          'Automacao: dia de retomar o orcamento (combinado para 18/08/2026).',
      });
      expect(realtime.broadcastParaClinica).toHaveBeenCalledWith(
        CLINICA,
        'automacao:alerta',
        expect.objectContaining({
          regra: 'RETOMAR_ORCAMENTO',
          conversaId: 'conversa-1',
          paciente: 'Marina Alves',
        }),
      );
      expect(envio.enviarTemplate).not.toHaveBeenCalled();
    });

    it('data que ja passou tambem lembra', async () => {
      manutencao.cliente.findMany.mockResolvedValue([
        emOrcamento({ retomarEm: new Date('2026-08-10T00:00:00.000Z') }),
      ]);

      expect((await service.executar(AGORA)).RETOMAR_ORCAMENTO).toBe(1);
    });

    it('amanha ainda nao e o dia, mesmo ja sendo amanha em UTC', async () => {
      // 22:30 de terca em Sao Paulo = 01:30 de quarta em UTC.
      const noite = new Date('2026-08-19T01:30:00.000Z');
      manutencao.cliente.findMany.mockResolvedValue([
        emOrcamento({ retomarEm: new Date('2026-08-19T00:00:00.000Z') }),
      ]);

      expect((await service.executar(noite)).RETOMAR_ORCAMENTO).toBe(0);
      expect(clienteEscopado.updateMany).not.toHaveBeenCalled();
    });

    it('com a clinica fechada, espera abrir', async () => {
      const noite = new Date('2026-08-18T23:30:00.000Z');
      manutencao.cliente.findMany.mockResolvedValue([emOrcamento()]);

      expect((await service.executar(noite)).RETOMAR_ORCAMENTO).toBe(0);
      expect(clienteEscopado.updateMany).not.toHaveBeenCalled();
    });

    it('mudou de coluna ou de data no meio da varredura: nao lembra', async () => {
      manutencao.cliente.findMany.mockResolvedValue([emOrcamento()]);
      clienteEscopado.updateMany.mockResolvedValue({ count: 0 });

      expect((await service.executar(AGORA)).RETOMAR_ORCAMENTO).toBe(0);
      expect(mensagem.create).not.toHaveBeenCalled();
      expect(realtime.broadcastParaClinica).not.toHaveBeenCalled();
    });

    it('sem conversa, so o aviso no painel', async () => {
      manutencao.cliente.findMany.mockResolvedValue([
        emOrcamento({ conversas: [] }),
      ]);

      expect((await service.executar(AGORA)).RETOMAR_ORCAMENTO).toBe(1);
      expect(mensagem.create).not.toHaveBeenCalled();
      expect(realtime.broadcastParaClinica).toHaveBeenCalled();
    });

    it('pede ao banco so quem esta em orcamento e ainda nao foi lembrado', async () => {
      await service.executar(AGORA);

      expect(manutencao.cliente.findMany.mock.calls[0][0].where).toMatchObject({
        statusFunil: 'ORCAMENTO',
        retomarEm: { not: null, lte: new Date('2026-08-19T00:00:00.000Z') },
        retomarLembradoEm: null,
      });
    });
  });

  describe('lembrete de consulta', () => {
    it('manda o template com nome, horario e clinica, na ordem certa', async () => {
      manutencao.agendamento.findMany
        .mockResolvedValueOnce([consulta()])
        .mockResolvedValue([]);

      const resultado = await service.executar(AGORA);

      expect(resultado.LEMBRETE_DE_CONSULTA).toBe(1);
      expect(envio.enviarTemplate).toHaveBeenCalledWith(
        CLINICA,
        'conversa-1',
        expect.objectContaining({
          nome: 'lembrete_consulta_v2',
          parametros: ['Marina', expect.stringContaining('19/08'), 'Clinica Modelo'],
        }),
      );
      expect(agendamentoEscopado.update).toHaveBeenCalledWith({
        where: { id: 'agendamento-1' },
        data: { lembreteEnviadoEm: AGORA },
      });
    });

    it('so procura consulta futura, dentro das proximas 24h e sem lembrete', async () => {
      await service.executar(AGORA);

      const { where } = manutencao.agendamento.findMany.mock.calls[0][0];
      expect(where.lembreteEnviadoEm).toBeNull();
      expect(where.inicioEm.gt).toEqual(AGORA);
      expect(where.inicioEm.lte).toEqual(
        new Date('2026-08-19T15:00:00.000Z'),
      );
    });
  });

  describe('follow-up de falta', () => {
    it('convida a remarcar e marca o agendamento', async () => {
      manutencao.agendamento.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          consulta({
            status: StatusAgendamento.FALTOU,
            inicioEm: new Date('2026-08-18T12:00:00.000Z'),
          }),
        ])
        .mockResolvedValue([]);
      templateMensagem.findUnique.mockResolvedValue({
        nome: 'retorno_falta',
        metaTemplateName: null,
        idioma: 'pt_BR',
        status: StatusAprovacaoMeta.APROVADO,
      });

      const resultado = await service.executar(AGORA);

      expect(resultado.FOLLOWUP_DE_FALTA).toBe(1);
      expect(envio.enviarTemplate).toHaveBeenCalledWith(
        CLINICA,
        'conversa-1',
        expect.objectContaining({ nome: 'retorno_falta' }),
      );
      expect(agendamentoEscopado.update).toHaveBeenCalledWith({
        where: { id: 'agendamento-1' },
        data: { followupFaltaEm: AGORA },
      });
    });

    it('espera uma hora depois do horario antes de tratar como falta', async () => {
      await service.executar(AGORA);

      const { where } = manutencao.agendamento.findMany.mock.calls[1][0];
      expect(where.status).toBe(StatusAgendamento.FALTOU);
      expect(where.inicioEm.lt).toEqual(new Date('2026-08-18T14:00:00.000Z'));
    });
  });

  describe('pesquisa de satisfacao', () => {
    it('sai um dia depois do atendimento', async () => {
      manutencao.agendamento.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          consulta({
            status: StatusAgendamento.ATENDIDO,
            inicioEm: new Date('2026-08-17T13:00:00.000Z'),
          }),
        ]);
      templateMensagem.findUnique.mockResolvedValue({
        nome: 'pesquisa_satisfacao',
        metaTemplateName: null,
        idioma: 'pt_BR',
        status: StatusAprovacaoMeta.APROVADO,
      });

      const resultado = await service.executar(AGORA);

      expect(resultado.PESQUISA_DE_SATISFACAO).toBe(1);
      expect(envio.enviarTemplate).toHaveBeenCalledWith(
        CLINICA,
        'conversa-1',
        expect.objectContaining({ parametros: ['Marina', 'Clinica Modelo'] }),
      );
      expect(agendamentoEscopado.update).toHaveBeenCalledWith({
        where: { id: 'agendamento-1' },
        data: { pesquisaEnviadaEm: AGORA },
      });
    });
  });

  describe('travas da ETP2', () => {
    beforeEach(() => {
      manutencao.agendamento.findMany
        .mockResolvedValueOnce([consulta()])
        .mockResolvedValue([]);
    });

    it('template pendente de aprovacao adia a automacao, sem tentar enviar', async () => {
      templateMensagem.findUnique.mockResolvedValue({
        nome: 'lembrete_consulta',
        status: StatusAprovacaoMeta.PENDENTE,
        idioma: 'pt_BR',
        metaTemplateName: null,
      });

      const resultado = await service.executar(AGORA);

      expect(envio.enviarTemplate).not.toHaveBeenCalled();
      expect(resultado.LEMBRETE_DE_CONSULTA).toBe(0);
      expect(resultado.ignorados).toBe(1);
      // Sem marca no banco: quando o template for aprovado, a regra dispara.
      expect(agendamentoEscopado.update).not.toHaveBeenCalled();
    });

    it('template inexistente tambem adia', async () => {
      templateMensagem.findUnique.mockResolvedValue(null);

      const resultado = await service.executar(AGORA);

      expect(resultado.ignorados).toBe(1);
    });

    it('paciente sem conversa nao tem onde registrar a mensagem', async () => {
      conversaEscopada.findFirst.mockResolvedValue(null);

      const resultado = await service.executar(AGORA);

      expect(envio.enviarTemplate).not.toHaveBeenCalled();
      expect(resultado.ignorados).toBe(1);
    });

    it('falha de envio nao marca a coluna: a proxima varredura tenta de novo', async () => {
      envio.enviarTemplate.mockRejectedValue(new Error('Meta fora do ar'));

      const resultado = await service.executar(AGORA);

      expect(resultado.LEMBRETE_DE_CONSULTA).toBe(0);
      expect(resultado.ignorados).toBe(1);
      expect(agendamentoEscopado.update).not.toHaveBeenCalled();
    });
  });

  describe('cifragem da ETP15', () => {
    it('le pelo cliente que decifra, e nunca pelo cru', async () => {
      manutencao.agendamento.findMany
        .mockResolvedValueOnce([consulta()])
        .mockResolvedValue([]);

      await service.executar(AGORA);

      expect(prisma.paraManutencao).toHaveBeenCalled();
      expect(prisma.agendamento.findMany).not.toHaveBeenCalled();
      expect(prisma.conversa.findMany).not.toHaveBeenCalled();
    });

    it('o nome do paciente chega legivel ao parametro do template', async () => {
      manutencao.agendamento.findMany
        .mockResolvedValueOnce([consulta()])
        .mockResolvedValue([]);

      await service.executar(AGORA);

      // Template e mensagem paga e nao da para corrigir depois de enviada: o
      // paciente receberia "Ola enc:v1:..." se a varredura lesse pelo cru.
      const [, , template] = envio.enviarTemplate.mock.calls[0];
      expect(template.parametros[0]).toBe('Marina');
      expect(template.parametros[0]).not.toContain('enc:v1:');
    });

    it('o aviso interno tambem sai com o nome legivel', async () => {
      manutencao.conversa.findMany.mockResolvedValue([conversaParada()]);

      await service.executar(AGORA);

      const [, , payload] = realtime.broadcastParaClinica.mock.calls[0];
      expect(payload.paciente).toBe('Marina Alves');
    });
  });

  describe('interruptor de operacao', () => {
    it('AUTOMACOES_ATIVAS=false nao dispara nada', async () => {
      config.get.mockReturnValue('false');
      manutencao.conversa.findMany.mockResolvedValue([
        {
          id: 'conversa-1',
          clinicaId: CLINICA,
          ultimaMensagemClienteEm: new Date('2026-08-18T14:00:00.000Z'),
          cliente: { nome: 'Marina', telefone: '5511970000101' },
        },
      ]);

      const resultado = await service.executar(AGORA);

      expect(service.ativas).toBe(false);
      expect(resultado.AVISO_SEM_RESPOSTA).toBe(0);
      expect(manutencao.conversa.findMany).not.toHaveBeenCalled();
      expect(envio.enviarTemplate).not.toHaveBeenCalled();
    });

    it('clinica com a chave desligada sai de todas as regras (Lote 2)', async () => {
      recursos.clinicasSem.mockResolvedValue(['clinica-desligada']);

      await service.executar(AGORA);

      expect(recursos.clinicasSem).toHaveBeenCalledWith('automacoes');
      for (const chamada of [
        ...manutencao.conversa.findMany.mock.calls,
        ...manutencao.agendamento.findMany.mock.calls,
      ]) {
        expect(chamada[0].where.clinicaId).toEqual({
          notIn: ['clinica-desligada'],
        });
      }
      // Conversa sem resposta + lembrete + falta + pesquisa.
      expect(
        manutencao.conversa.findMany.mock.calls.length +
          manutencao.agendamento.findMany.mock.calls.length,
      ).toBe(4);
    });

    it('sem clinica desligada, a consulta fica como antes', async () => {
      await service.executar(AGORA);

      expect(
        manutencao.conversa.findMany.mock.calls[0][0].where,
      ).not.toHaveProperty('clinicaId');
    });

    it('sem a variavel definida, as automacoes ficam ligadas', async () => {
      config.get.mockReturnValue(undefined);

      expect(service.ativas).toBe(true);
    });
  });

  it('usa o cliente escopado por clinica para escrever', async () => {
    manutencao.conversa.findMany.mockResolvedValue([
      {
        id: 'conversa-1',
        clinicaId: CLINICA,
        esperaDesde: new Date('2026-08-18T14:00:00.000Z'),
        alertaSemRespostaEm: null,
        cliente: { nome: 'Marina', telefone: '5511970000101' },
      },
    ]);

    await service.executar(AGORA);

    expect(prisma.paraClinica).toHaveBeenCalledWith(CLINICA);
  });
});

describe('regras', () => {
  it('descreve as regras da ETP14, com o aviso em dois degraus (Lote 2)', () => {
    expect(REGRAS.map((regra) => regra.nome)).toEqual([
      'AVISO_SEM_RESPOSTA',
      'AVISO_SUPERVISAO',
      'RETOMAR_ORCAMENTO',
      'LEMBRETE_DE_CONSULTA',
      'FOLLOWUP_DE_FALTA',
      'PESQUISA_DE_SATISFACAO',
    ]);
  });

  it('so os avisos internos dispensam template aprovado', () => {
    const semTemplate = REGRAS.filter((regra) => regra.template === null);

    expect(semTemplate.map((regra) => regra.nome)).toEqual([
      'AVISO_SEM_RESPOSTA',
      'AVISO_SUPERVISAO',
      'RETOMAR_ORCAMENTO',
    ]);
  });
});

describe('primeiroNome', () => {
  it('usa o primeiro nome do paciente na mensagem', () => {
    expect(primeiroNome('Marina Alves Souza', '5511')).toBe('Marina');
  });

  it('cai no telefone quando o cadastro nao tem nome', () => {
    expect(primeiroNome(null, '5511970000101')).toBe('5511970000101');
    expect(primeiroNome('   ', '5511970000101')).toBe('5511970000101');
  });
});
