import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PapelUsuario } from '@prisma/client';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { UsuarioAutenticado } from '../auth/auth.types';
import { MidiaService } from '../midia/midia.service';
import { PrismaService } from '../prisma/prisma.service';
import { LgpdService } from './lgpd.service';
import { ManutencaoService } from './manutencao.service';

const CLINICA = 'clinica-1';

const admin: UsuarioAutenticado = {
  id: 'u1',
  clinicaId: CLINICA,
  papel: PapelUsuario.ADMIN,
  email: 'admin@clinica.local',
};

const LGPD_CONFIG = {
  exigir2faGestao: true,
  retencaoLeadMeses: 24,
  retencaoPacienteMeses: 60,
  retencaoRecusaDias: 30,
  manutencaoMaxHoras: 8,
};

describe('LgpdService (ETP15)', () => {
  const cliente = {
    findUnique: jest.fn(),
    findUniqueOrThrow: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
    count: jest.fn(),
  };
  const mensagem = { updateMany: jest.fn() };
  const agendamento = { updateMany: jest.fn() };
  const sugestaoDoAssistente = { deleteMany: jest.fn() };
  const mensagemImportada = { deleteMany: jest.fn() };
  const escopado = {
    cliente,
    mensagem,
    agendamento,
    sugestaoDoAssistente,
    mensagemImportada,
    $transaction: jest.fn(async (ops: unknown[]) => ops),
  };
  const prisma = {
    paraClinica: jest.fn(() => escopado),
    clinica: { findMany: jest.fn() },
    acessoManutencao: { findMany: jest.fn(), update: jest.fn() },
    usuario: { update: jest.fn() },
    refreshToken: { updateMany: jest.fn() },
    $transaction: jest.fn(async (ops: unknown[]) => ops),
  };
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };
  const midia = { apagarDoCliente: jest.fn().mockResolvedValue(0) };

  function criar(): LgpdService {
    return new LgpdService(
      prisma as unknown as PrismaService,
      auditoria as unknown as AuditoriaService,
      midia as unknown as MidiaService,
      { getOrThrow: () => LGPD_CONFIG } as unknown as ConfigService,
    );
  }

  const cadastro = {
    id: 'cliente-1',
    telefone: '5511987654321',
    nome: 'Maria das Dores',
    cidade: null,
    anonimizadoEm: null,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.paraClinica.mockReturnValue(escopado);
    cliente.findUnique.mockResolvedValue(cadastro);
    cliente.findUniqueOrThrow.mockResolvedValue(cadastro);
    cliente.findMany.mockResolvedValue([]);
    prisma.clinica.findMany.mockResolvedValue([{ id: CLINICA }]);
    prisma.acessoManutencao.findMany.mockResolvedValue([]);
  });

  describe('anonimizacao', () => {
    it('apaga os dados pessoais e marca a data', async () => {
      await criar().anonimizar(CLINICA, 'cliente-1', 'PEDIDO_DO_TITULAR');

      const dados = cliente.update.mock.calls[0][0].data;
      expect(dados).toMatchObject({
        nome: null,
        email: null,
        idade: null,
        tratamento: null,
        observacoes: null,
        anonimizadoEm: expect.any(Date),
      });
      expect(dados.telefone).not.toBe(cadastro.telefone);
    });

    it('apaga o texto das mensagens, que e o dado mais sensivel', async () => {
      await criar().anonimizar(CLINICA, 'cliente-1', 'RETENCAO_LEAD');

      expect(mensagem.updateMany).toHaveBeenCalledWith({
        where: { conversa: { clienteId: 'cliente-1' } },
        data: {
          texto: null,
          transcricao: null,
          arquivoId: null,
          arquivoUrl: null,
          arquivoNome: null,
        },
      });
    });

    it('apaga as sugestoes do assistente da conversa do paciente (Lote 3)', async () => {
      await criar().anonimizar(CLINICA, 'cliente-1', 'RETENCAO_LEAD');

      expect(sugestaoDoAssistente.deleteMany).toHaveBeenCalledWith({
        where: { conversa: { clienteId: 'cliente-1' } },
      });
    });

    it('apaga o historico trazido de outra plataforma (Lote 10)', async () => {
      await criar().anonimizar(CLINICA, 'cliente-1', 'RETENCAO_LEAD');

      expect(mensagemImportada.deleteMany).toHaveBeenCalledWith({
        where: { clienteId: 'cliente-1' },
      });
    });

    it('apaga procedimento e observacao da consulta, mas nao data e valor', async () => {
      await criar().anonimizar(CLINICA, 'cliente-1', 'RETENCAO_PACIENTE');

      expect(agendamento.updateMany.mock.calls[0][0].data).toEqual({
        procedimento: null,
        observacao: null,
      });
    });

    it('congela a cidade estimada pelo DDD antes de trocar o telefone', async () => {
      // Sem isso, o "leads por cidade" da ETP12 mudaria de valor para tras a
      // cada anonimizacao, porque a estimativa por DDD perderia o numero.
      await criar().anonimizar(CLINICA, 'cliente-1', 'RETENCAO_LEAD');

      expect(cliente.update.mock.calls[0][0].data.cidade).toBe('São Paulo');
    });

    it('cidade ja informada pelo atendente vence a estimativa', async () => {
      cliente.findUniqueOrThrow.mockResolvedValue({
        ...cadastro,
        cidade: 'Santo André',
      });

      await criar().anonimizar(CLINICA, 'cliente-1', 'RETENCAO_LEAD');

      expect(cliente.update.mock.calls[0][0].data.cidade).toBe('Santo André');
    });
  });

  describe('direito ao esquecimento', () => {
    it('anonimiza e registra o motivo na trilha', async () => {
      await criar().esquecerCliente(CLINICA, 'cliente-1', admin, 'Pedido por telefone');

      expect(auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({
          recurso: 'cliente',
          recursoId: 'cliente-1',
          detalhes: { motivo: 'Pedido por telefone' },
        }),
      );
    });

    it('paciente inexistente devolve 404', async () => {
      cliente.findUnique.mockResolvedValue(null);

      await expect(
        criar().esquecerCliente(CLINICA, 'sumiu', admin, 'motivo'),
      ).rejects.toThrow(NotFoundException);
    });

    it('cadastro ja anonimizado nao e anonimizado de novo', async () => {
      const anonimizadoEm = new Date('2026-01-01T00:00:00.000Z');
      cliente.findUnique.mockResolvedValue({ ...cadastro, anonimizadoEm });

      const resultado = await criar().esquecerCliente(
        CLINICA,
        'cliente-1',
        admin,
        'motivo',
      );

      expect(resultado.anonimizadoEm).toBe(anonimizadoEm);
      expect(cliente.update).not.toHaveBeenCalled();
    });
  });

  describe('varredura de retencao', () => {
    it('separa lead de paciente pelo comparecimento', async () => {
      await criar().executarRetencao(new Date('2026-08-19T12:00:00.000Z'));

      const filtros = cliente.findMany.mock.calls.map((chamada) => chamada[0].where);
      const lead = filtros[1];
      const paciente = filtros[2];

      expect(lead.agendamentos).toEqual({ none: { status: 'ATENDIDO' } });
      expect(paciente.agendamentos).toEqual({ some: { status: 'ATENDIDO' } });
      // Quem falou recentemente nunca entra, mesmo com cadastro antigo.
      expect(lead.conversas.none.ultimaMensagemEm.gt).toEqual(
        new Date('2024-08-19T12:00:00.000Z'),
      );
    });

    it('ultimo contato na plataforma anterior tambem segura o cadastro (Lote 10)', async () => {
      await criar().executarRetencao(new Date('2026-08-19T12:00:00.000Z'));

      const [, lead, paciente] = cliente.findMany.mock.calls.map(
        (chamada) => chamada[0].where,
      );

      expect(lead.OR).toEqual([
        { contatoAnteriorEm: null },
        { contatoAnteriorEm: { lte: new Date('2024-08-19T12:00:00.000Z') } },
      ]);
      expect(paciente.OR).toEqual([
        { contatoAnteriorEm: null },
        { contatoAnteriorEm: { lte: new Date('2021-08-19T12:00:00.000Z') } },
      ]);
    });

    it('nunca reprocessa quem ja foi anonimizado', async () => {
      await criar().executarRetencao();

      for (const chamada of cliente.findMany.mock.calls) {
        expect(chamada[0].where.anonimizadoEm).toBeNull();
      }
    });
  });

  describe('acessos de manutencao vencidos', () => {
    it('encerra, desativa o usuario e revoga as sessoes', async () => {
      prisma.acessoManutencao.findMany.mockResolvedValue([
        { id: 'a1', usuarioId: 'u9', clinicaId: CLINICA, motivo: 'suporte' },
      ]);

      const encerrados = await criar().encerrarAcessosVencidos();

      expect(encerrados).toBe(1);
      expect(prisma.usuario.update).toHaveBeenCalledWith({
        where: { id: 'u9' },
        data: { ativo: false },
      });
      expect(prisma.refreshToken.updateMany).toHaveBeenCalled();
      expect(auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({ acao: 'Acesso de manutencao expirado' }),
      );
    });
  });
});

describe('ManutencaoService (ETP15)', () => {
  const prisma = {
    $transaction: jest.fn(),
    paraClinica: jest.fn(),
  };
  const auditoria = { registrar: jest.fn().mockResolvedValue(undefined) };

  function criar(): ManutencaoService {
    return new ManutencaoService(
      prisma as unknown as PrismaService,
      auditoria as unknown as AuditoriaService,
      { getOrThrow: () => LGPD_CONFIG } as unknown as ConfigService,
    );
  }

  it('recusa concessao mais longa que o teto', async () => {
    await expect(
      criar().conceder(admin, { motivo: 'investigar erro', horas: 24 }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('cria usuario descartavel e devolve a senha uma unica vez', async () => {
    prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) =>
      fn({
        usuario: { create: jest.fn().mockResolvedValue({ id: 'u9' }) },
        acessoManutencao: {
          create: jest.fn().mockResolvedValue({ id: 'a1', motivo: 'investigar erro' }),
        },
      }),
    );

    const concessao = await criar().conceder(admin, {
      motivo: 'investigar erro',
      horas: 4,
    });

    expect(concessao.email).toMatch(/^manutencao-[0-9a-f]{8}@suporte\.local$/);
    expect(concessao.senha).toHaveLength(16);
    expect(concessao.expiraEm.getTime()).toBeGreaterThan(Date.now());
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'Acesso de manutencao concedido' }),
    );
  });
});
