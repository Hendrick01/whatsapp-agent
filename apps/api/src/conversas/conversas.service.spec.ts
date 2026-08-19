import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  EtapaBot,
  PapelUsuario,
  RemetenteMensagem,
  StatusConversa,
  StatusFunil,
  TipoMensagem,
} from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { EnvioService } from '../whatsapp/envio.service';
import { ConversasService } from './conversas.service';

const CLINICA = 'clinica-1';
const CONVERSA = 'conversa-1';

const ana: UsuarioAutenticado = {
  id: 'usuario-1',
  clinicaId: CLINICA,
  papel: PapelUsuario.ATENDENTE,
  email: 'ana@clinica.local',
};

const supervisor: UsuarioAutenticado = {
  ...ana,
  id: 'usuario-9',
  papel: PapelUsuario.SUPERVISOR,
};

function clienteBase(parcial: Record<string, unknown> = {}) {
  return {
    id: 'cliente-1',
    nome: 'Maria',
    telefone: '5511987654321',
    email: null,
    idade: 34,
    origem: 'Facebook',
    tratamento: 'Implante',
    statusFunil: StatusFunil.EM_ATENDIMENTO,
    observacoes: null,
    criadoEm: new Date('2026-08-17T10:00:00.000Z'),
    campanha: { nome: 'Implante agosto' },
    ...parcial,
  };
}

function conversaBase(parcial: Record<string, unknown> = {}) {
  return {
    id: CONVERSA,
    clienteId: 'cliente-1',
    status: StatusConversa.EM_ATENDIMENTO,
    etapaBot: EtapaBot.CONCLUIDA,
    atendenteId: ana.id,
    atendenteSugeridoId: null,
    assumidaEm: new Date(),
    naoLidas: 3,
    ultimaMensagemEm: new Date('2026-08-17T12:00:00.000Z'),
    ultimaMensagemClienteEm: new Date(Date.now() - 60 * 60 * 1000),
    cliente: clienteBase(),
    campanha: null,
    mensagens: [{ texto: 'Ola', tipo: TipoMensagem.TEXTO }],
    ...parcial,
  };
}

describe('ConversasService', () => {
  const conversa = { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() };
  const mensagem = { findMany: jest.fn(), findUnique: jest.fn() };
  const cliente = { update: jest.fn() };
  const agendamento = { findFirst: jest.fn() };
  const escopado = { conversa, mensagem, cliente, agendamento };
  const prisma = { paraClinica: jest.fn(() => escopado) };
  const envio = { enviarTexto: jest.fn() };
  const realtime = { broadcastParaClinica: jest.fn() };

  let service: ConversasService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.paraClinica.mockReturnValue(escopado);
    conversa.findMany.mockResolvedValue([conversaBase()]);
    conversa.findUnique.mockResolvedValue(conversaBase());
    conversa.update.mockResolvedValue({});
    mensagem.findMany.mockResolvedValue([]);
    mensagem.findUnique.mockResolvedValue({ id: 'mensagem-1' });
    cliente.update.mockResolvedValue({});
    agendamento.findFirst.mockResolvedValue(null);
    envio.enviarTexto.mockResolvedValue({
      waMessageId: 'wamid.SAIU',
      simulado: true,
    });

    service = new ConversasService(
      prisma as unknown as PrismaService,
      envio as unknown as EnvioService,
      realtime as unknown as RealtimeGateway,
    );
  });

  describe('lista (coluna da esquerda)', () => {
    it('esconde conversas encerradas por padrao e ordena pela mais recente', async () => {
      await service.listar(ana);

      expect(conversa.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { status: { not: StatusConversa.ENCERRADA } },
          orderBy: { ultimaMensagemEm: 'desc' },
        }),
      );
    });

    it('filtra pelas minhas conversas quando pedido', async () => {
      await service.listar(ana, { apenasMinhas: true });

      expect(conversa.findMany.mock.calls[0][0].where.atendenteId).toBe(ana.id);
    });

    // Ver `cripto/busca.ts`: com o nome cifrado (ETP15), o filtro por nome saiu
    // do SQL e virou filtro em memoria sobre uma janela das conversas recentes.
    it('busca por nome filtra depois de decifrar, nao no banco', async () => {
      conversa.findMany.mockResolvedValue([
        conversaBase(),
        conversaBase({
          id: 'conversa-2',
          cliente: {
            id: 'cliente-2',
            nome: 'Joana',
            telefone: '5511970000202',
            origem: 'Orgânico',
          },
        }),
      ]);

      const lista = await service.listar(ana, { busca: ' Maria ' });

      expect(conversa.findMany.mock.calls[0][0].where.cliente).toBeUndefined();
      expect(lista.map((item) => item.nome)).toEqual(['Maria']);
    });

    it('resume a ultima mensagem para a previa da lista', async () => {
      const [item] = await service.listar(ana);

      expect(item).toMatchObject({
        conversaId: CONVERSA,
        nome: 'Maria',
        naoLidas: 3,
        ultimaMensagem: 'Ola',
      });
    });

    it('midia sem legenda vira rotulo em vez de previa vazia', async () => {
      conversa.findMany.mockResolvedValue([
        conversaBase({
          mensagens: [{ texto: null, tipo: TipoMensagem.AUDIO }],
        }),
      ]);

      const [item] = await service.listar(ana);

      expect(item.ultimaMensagem).toContain('Áudio');
    });

    it('conversa sem mensagem nenhuma nao quebra a lista', async () => {
      conversa.findMany.mockResolvedValue([conversaBase({ mensagens: [] })]);

      const [item] = await service.listar(ana);

      expect(item.ultimaMensagem).toBeNull();
    });
  });

  describe('detalhe (coluna da direita)', () => {
    it('traz os dados que a ETP6 pede', async () => {
      const detalhe = await service.detalhar(ana, CONVERSA);

      expect(detalhe.cliente).toMatchObject({
        telefone: '5511987654321',
        origem: 'Facebook',
        tratamento: 'Implante',
        statusFunil: StatusFunil.EM_ATENDIMENTO,
      });
    });

    it('a campanha da entrada tem prioridade sobre a do primeiro contato', async () => {
      conversa.findUnique.mockResolvedValue(
        conversaBase({ campanha: { nome: 'Clareamento setembro' } }),
      );

      const detalhe = await service.detalhar(ana, CONVERSA);

      expect(detalhe.cliente.campanha).toBe('Clareamento setembro');
    });

    it('mostra o dentista do agendamento mais recente', async () => {
      agendamento.findFirst.mockResolvedValue({
        dentista: { id: 'd1', nome: 'Dra. Silva', especialidade: 'Implantes' },
      });

      const detalhe = await service.detalhar(ana, CONVERSA);

      expect(detalhe.dentista).toEqual({
        id: 'd1',
        nome: 'Dra. Silva',
        especialidade: 'Implantes',
      });
    });

    it('sinaliza a janela de 24h aberta e fechada (ETP2)', async () => {
      expect((await service.detalhar(ana, CONVERSA)).dentroDaJanela).toBe(true);

      conversa.findUnique.mockResolvedValue(
        conversaBase({
          ultimaMensagemClienteEm: new Date(Date.now() - 25 * 60 * 60 * 1000),
        }),
      );

      expect((await service.detalhar(ana, CONVERSA)).dentroDaJanela).toBe(false);
    });

    it('conversa inexistente devolve 404', async () => {
      conversa.findUnique.mockResolvedValue(null);

      await expect(service.detalhar(ana, CONVERSA)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('historico (coluna do centro)', () => {
    it('devolve em ordem cronologica, mesmo buscando do fim para tras', async () => {
      mensagem.findMany.mockResolvedValue([
        { id: 'b', enviadaEm: new Date('2026-08-17T12:00:00.000Z'), remetente: RemetenteMensagem.CLIENTE },
        { id: 'a', enviadaEm: new Date('2026-08-17T11:00:00.000Z'), remetente: RemetenteMensagem.CLIENTE },
      ]);

      const historico = await service.mensagens(ana, CONVERSA);

      expect(historico.map((m) => m.id)).toEqual(['a', 'b']);
    });

    it('pagina para tras a partir de antesDe', async () => {
      const antesDe = new Date('2026-08-17T11:00:00.000Z');

      await service.mensagens(ana, CONVERSA, { antesDe, limite: 10 });

      expect(mensagem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { conversaId: CONVERSA, enviadaEm: { lt: antesDe } },
          take: 10,
        }),
      );
    });

    it('limita o tamanho da pagina mesmo se pedirem mais', async () => {
      await service.mensagens(ana, CONVERSA, { limite: 5000 });

      expect(mensagem.findMany.mock.calls[0][0].take).toBe(200);
    });
  });

  describe('responder o paciente', () => {
    it('envia como ATENDENTE, identificando quem escreveu', async () => {
      const resultado = await service.responder(ana, CONVERSA, 'Bom dia!');

      expect(envio.enviarTexto).toHaveBeenCalledWith(
        CLINICA,
        CONVERSA,
        'Bom dia!',
        { remetente: RemetenteMensagem.ATENDENTE, usuarioId: ana.id },
      );
      expect(resultado.waMessageId).toBe('wamid.SAIU');
    });

    it('recusa quem nao assumiu a conversa (exclusividade da ETP8)', async () => {
      conversa.findUnique.mockResolvedValue(
        conversaBase({ atendenteId: 'outro-atendente' }),
      );

      await expect(
        service.responder(ana, CONVERSA, 'Bom dia!'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(envio.enviarTexto).not.toHaveBeenCalled();
    });

    it('recusa responder conversa que ninguem assumiu', async () => {
      conversa.findUnique.mockResolvedValue(
        conversaBase({ atendenteId: null, status: StatusConversa.AGUARDANDO }),
      );

      await expect(
        service.responder(ana, CONVERSA, 'Bom dia!'),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('marcar como lida', () => {
    it('zera o contador e avisa o painel', async () => {
      const resultado = await service.marcarComoLida(ana, CONVERSA);

      expect(conversa.update).toHaveBeenCalledWith({
        where: { id: CONVERSA },
        data: { naoLidas: 0 },
      });
      expect(realtime.broadcastParaClinica).toHaveBeenCalledWith(
        CLINICA,
        'conversa:lida',
        expect.objectContaining({ conversaId: CONVERSA }),
      );
      expect(resultado).toEqual({ naoLidas: 0 });
    });
  });

  describe('anotacoes do cliente', () => {
    it('salva nome e observacoes de quem esta atendendo', async () => {
      await service.atualizarCliente(ana, CONVERSA, {
        nome: ' Maria Souza ',
        observacoes: ' Prefere manha ',
      });

      expect(cliente.update).toHaveBeenCalledWith({
        where: { id: 'cliente-1' },
        data: { nome: 'Maria Souza', observacoes: 'Prefere manha' },
      });
    });

    it('texto em branco limpa o campo em vez de gravar string vazia', async () => {
      await service.atualizarCliente(ana, CONVERSA, { observacoes: '   ' });

      expect(cliente.update.mock.calls[0][0].data.observacoes).toBeNull();
    });

    it('atendente que nao assumiu nao edita o cadastro', async () => {
      conversa.findUnique.mockResolvedValue(
        conversaBase({ atendenteId: 'outro-atendente' }),
      );

      await expect(
        service.atualizarCliente(ana, CONVERSA, { observacoes: 'x' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('supervisao edita mesmo sem ter assumido', async () => {
      conversa.findUnique.mockResolvedValue(
        conversaBase({ atendenteId: 'outro-atendente' }),
      );

      await service.atualizarCliente(supervisor, CONVERSA, {
        observacoes: 'Paciente ligou',
      });

      expect(cliente.update).toHaveBeenCalled();
    });
  });

  it('usa o cliente Prisma escopado na clinica', async () => {
    await service.listar(ana);

    expect(prisma.paraClinica).toHaveBeenCalledWith(CLINICA);
  });
});
