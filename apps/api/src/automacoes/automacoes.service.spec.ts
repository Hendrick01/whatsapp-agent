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
  const conversaEscopada = { update: jest.fn(), findFirst: jest.fn() };
  const agendamentoEscopado = { update: jest.fn() };
  const templateMensagem = { findUnique: jest.fn() };
  const mensagem = { create: jest.fn() };
  const escopado = {
    conversa: conversaEscopada,
    agendamento: agendamentoEscopado,
    templateMensagem,
    mensagem,
  };
  const prisma = {
    paraClinica: jest.fn(() => escopado),
    conversa: { findMany: jest.fn() },
    agendamento: { findMany: jest.fn() },
  };
  const envio = { enviarTemplate: jest.fn() };
  const realtime = { broadcastParaClinica: jest.fn() };
  const config = { get: jest.fn() };

  let service: AutomacoesService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.paraClinica.mockReturnValue(escopado);
    prisma.conversa.findMany.mockResolvedValue([]);
    prisma.agendamento.findMany.mockResolvedValue([]);
    conversaEscopada.update.mockResolvedValue({});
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

    service = new AutomacoesService(
      prisma as unknown as PrismaService,
      envio as unknown as EnvioService,
      realtime as unknown as RealtimeGateway,
      config as unknown as ConfigService,
    );
  });

  describe('aviso de conversa sem resposta', () => {
    const parada = {
      id: 'conversa-1',
      clinicaId: CLINICA,
      ultimaMensagemClienteEm: new Date('2026-08-18T14:45:00.000Z'),
      cliente: { nome: 'Marina Alves', telefone: '5511970000101' },
    };

    it('avisa a equipe e marca a conversa para nao repetir', async () => {
      prisma.conversa.findMany.mockResolvedValue([parada]);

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
      expect(conversaEscopada.update).toHaveBeenCalledWith({
        where: { id: 'conversa-1' },
        data: { alertaSemRespostaEm: AGORA },
      });
    });

    it('e alerta interno: nao gasta template nem fala com o paciente', async () => {
      prisma.conversa.findMany.mockResolvedValue([parada]);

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

    it('so olha conversa na fila e ainda sem alerta', async () => {
      await service.executar(AGORA);

      expect(prisma.conversa.findMany.mock.calls[0][0].where).toMatchObject({
        status: StatusConversa.AGUARDANDO,
        alertaSemRespostaEm: null,
      });
    });
  });

  describe('lembrete de consulta', () => {
    it('manda o template com nome, horario e clinica, na ordem certa', async () => {
      prisma.agendamento.findMany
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

      const { where } = prisma.agendamento.findMany.mock.calls[0][0];
      expect(where.lembreteEnviadoEm).toBeNull();
      expect(where.inicioEm.gt).toEqual(AGORA);
      expect(where.inicioEm.lte).toEqual(
        new Date('2026-08-19T15:00:00.000Z'),
      );
    });
  });

  describe('follow-up de falta', () => {
    it('convida a remarcar e marca o agendamento', async () => {
      prisma.agendamento.findMany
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

      const { where } = prisma.agendamento.findMany.mock.calls[1][0];
      expect(where.status).toBe(StatusAgendamento.FALTOU);
      expect(where.inicioEm.lt).toEqual(new Date('2026-08-18T14:00:00.000Z'));
    });
  });

  describe('pesquisa de satisfacao', () => {
    it('sai um dia depois do atendimento', async () => {
      prisma.agendamento.findMany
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
      prisma.agendamento.findMany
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

  describe('interruptor de operacao', () => {
    it('AUTOMACOES_ATIVAS=false nao dispara nada', async () => {
      config.get.mockReturnValue('false');
      prisma.conversa.findMany.mockResolvedValue([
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
      expect(prisma.conversa.findMany).not.toHaveBeenCalled();
      expect(envio.enviarTemplate).not.toHaveBeenCalled();
    });

    it('sem a variavel definida, as automacoes ficam ligadas', async () => {
      config.get.mockReturnValue(undefined);

      expect(service.ativas).toBe(true);
    });
  });

  it('usa o cliente escopado por clinica para escrever', async () => {
    prisma.conversa.findMany.mockResolvedValue([
      {
        id: 'conversa-1',
        clinicaId: CLINICA,
        ultimaMensagemClienteEm: new Date('2026-08-18T14:00:00.000Z'),
        cliente: { nome: 'Marina', telefone: '5511970000101' },
      },
    ]);

    await service.executar(AGORA);

    expect(prisma.paraClinica).toHaveBeenCalledWith(CLINICA);
  });
});

describe('regras', () => {
  it('descreve as quatro regras da ETP14', () => {
    expect(REGRAS.map((regra) => regra.nome)).toEqual([
      'AVISO_SEM_RESPOSTA',
      'LEMBRETE_DE_CONSULTA',
      'FOLLOWUP_DE_FALTA',
      'PESQUISA_DE_SATISFACAO',
    ]);
  });

  it('so o aviso interno dispensa template aprovado', () => {
    const semTemplate = REGRAS.filter((regra) => regra.template === null);

    expect(semTemplate.map((regra) => regra.nome)).toEqual([
      'AVISO_SEM_RESPOSTA',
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
