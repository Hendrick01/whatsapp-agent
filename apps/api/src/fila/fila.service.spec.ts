import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  PapelUsuario,
  RemetenteMensagem,
  StatusConversa,
  StatusEntrega,
} from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { RecursosService } from '../recursos/recursos.service';
import { UnidadesService } from '../unidades/unidades.service';
import { FilaService, MINUTOS_ATE_LIBERAR } from './fila.service';

const CLINICA = 'clinica-1';
const CONVERSA = 'conversa-1';

const atendente: UsuarioAutenticado = {
  id: 'usuario-1',
  clinicaId: CLINICA,
  papel: PapelUsuario.ATENDENTE,
  email: 'ana@clinica.local',
};

const supervisor: UsuarioAutenticado = {
  id: 'usuario-9',
  clinicaId: CLINICA,
  papel: PapelUsuario.SUPERVISOR,
  email: 'chefe@clinica.local',
};

function conversaBase(parcial: Record<string, unknown> = {}) {
  return {
    id: CONVERSA,
    clienteId: 'cliente-1',
    status: StatusConversa.AGUARDANDO,
    atendenteId: null,
    atendenteSugeridoId: null,
    assumidaEm: null,
    ultimaRespostaAtendenteEm: null,
    ultimaMensagemEm: new Date('2026-08-17T12:00:00.000Z'),
    ultimaMensagemClienteEm: new Date('2026-08-17T12:00:00.000Z'),
    criadoEm: new Date('2026-08-17T11:00:00.000Z'),
    naoLidas: 2,
    cliente: {
      nome: 'Maria',
      telefone: '5511987654321',
      origem: 'Orgânico',
      tratamento: 'Implante',
    },
    ...parcial,
  };
}

describe('FilaService', () => {
  const conversa = {
    findUnique: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
    count: jest.fn(),
  };
  const usuario = { findMany: jest.fn(), findFirst: jest.fn(), update: jest.fn() };
  const mensagem = { create: jest.fn(), findFirst: jest.fn() };
  const escopado = { conversa, usuario, mensagem };
  // A varredura le pelo cliente de manutencao, que decifra `cliente.nome`
  // (ETP15). O cliente cru fica devolvendo texto cifrado de proposito: se
  // alguem voltar a ler por ele, o aviso do painel mostraria `enc:v1:...` no
  // lugar do nome do paciente, e o teste acusa.
  const manutencao = { conversa: { findMany: jest.fn() } };
  const prisma = {
    paraClinica: jest.fn(() => escopado),
    paraManutencao: jest.fn(() => manutencao),
    conversa: {
      findMany: jest.fn(async () => [
        {
          id: CONVERSA,
          clinicaId: CLINICA,
          assumidaEm: new Date('2026-08-17T12:30:00.000Z'),
          ultimaRespostaAtendenteEm: null,
          cliente: { nome: 'enc:v1:AAAA.BBBB.CCCC', telefone: '5511970000101' },
        },
      ]),
    },
  };
  const realtime = { broadcastParaClinica: jest.fn() };
  const recursos = { ligado: jest.fn() };
  const unidades = {
    filtroDeConversas: jest.fn(),
    conferirConversa: jest.fn(),
    unidadeDaConversa: jest.fn(),
  };

  let service: FilaService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.paraClinica.mockReturnValue(escopado);
    prisma.paraManutencao.mockReturnValue(manutencao);
    conversa.findUnique.mockResolvedValue(conversaBase());
    conversa.findMany.mockResolvedValue([]);
    conversa.update.mockResolvedValue({});
    conversa.count.mockResolvedValue(0);
    usuario.findMany.mockResolvedValue([]);
    usuario.update.mockResolvedValue({});
    mensagem.create.mockResolvedValue({ id: 'nota-1' });
    manutencao.conversa.findMany.mockResolvedValue([]);

    recursos.ligado.mockResolvedValue(true);

    service = new FilaService(
      prisma as unknown as PrismaService,
      realtime as unknown as RealtimeGateway,
      recursos as unknown as RecursosService,
      unidades as unknown as UnidadesService,
    );
    // Clinica sem unidades: ninguem restrito, conversa sem unidade.
    unidades.filtroDeConversas.mockResolvedValue(null);
    unidades.conferirConversa.mockResolvedValue(undefined);
    unidades.unidadeDaConversa.mockResolvedValue(null);
  });

  describe('assumir (ETP8)', () => {
    it('tira a conversa da fila e registra quem assumiu', async () => {
      const resultado = await service.assumir(atendente, CONVERSA);

      expect(conversa.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: StatusConversa.EM_ATENDIMENTO,
            atendenteId: atendente.id,
            assumidaEm: expect.any(Date),
            atendenteSugeridoId: null,
          }),
        }),
      );
      expect(resultado.conversaId).toBe(CONVERSA);
    });

    it('marca o atendente como online: clicar em assumir e prova de presenca', async () => {
      await service.assumir(atendente, CONVERSA);

      expect(usuario.update).toHaveBeenCalledWith({
        where: { id: atendente.id },
        data: { online: true },
      });
    });

    it('deixa a nota no historico da conversa, sem enviar nada ao paciente', async () => {
      await service.assumir(atendente, CONVERSA);

      expect(mensagem.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            remetente: RemetenteMensagem.SISTEMA,
            statusEntrega: StatusEntrega.INTERNA,
            texto: expect.stringContaining(atendente.email),
          }),
        }),
      );
    });

    it('recusa quando outro atendente ja assumiu', async () => {
      conversa.findUnique.mockResolvedValue(
        conversaBase({
          status: StatusConversa.EM_ATENDIMENTO,
          atendenteId: 'outro-atendente',
        }),
      );

      await expect(service.assumir(atendente, CONVERSA)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(conversa.update).not.toHaveBeenCalled();
    });

    it('assumir de novo a propria conversa nao reinicia o prazo', async () => {
      conversa.findUnique.mockResolvedValue(
        conversaBase({
          status: StatusConversa.EM_ATENDIMENTO,
          atendenteId: atendente.id,
          assumidaEm: new Date('2026-08-17T12:00:00.000Z'),
        }),
      );

      await service.assumir(atendente, CONVERSA);

      expect(conversa.update).not.toHaveBeenCalled();
      expect(mensagem.create).not.toHaveBeenCalled();
    });

    it('permite assumir conversa ainda em triagem com o bot', async () => {
      conversa.findUnique.mockResolvedValue(
        conversaBase({ status: StatusConversa.BOT }),
      );

      await service.assumir(atendente, CONVERSA);

      expect(conversa.update).toHaveBeenCalled();
    });

    it('recusa conversa encerrada', async () => {
      conversa.findUnique.mockResolvedValue(
        conversaBase({ status: StatusConversa.ENCERRADA }),
      );

      await expect(service.assumir(atendente, CONVERSA)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('conversa inexistente devolve 404', async () => {
      conversa.findUnique.mockResolvedValue(null);

      await expect(service.assumir(atendente, CONVERSA)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('liberar', () => {
    beforeEach(() => {
      conversa.findUnique.mockResolvedValue(
        conversaBase({
          status: StatusConversa.EM_ATENDIMENTO,
          atendenteId: atendente.id,
          assumidaEm: new Date(),
        }),
      );
    });

    it('devolve a conversa para a fila e limpa o atendente', async () => {
      await service.liberar(atendente, CONVERSA);

      expect(conversa.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: StatusConversa.AGUARDANDO,
            atendenteId: null,
            assumidaEm: null,
          }),
        }),
      );
    });

    it('recusa quem nao assumiu e nao e supervisao', async () => {
      const outro: UsuarioAutenticado = { ...atendente, id: 'usuario-2' };

      await expect(service.liberar(outro, CONVERSA)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('supervisor pode liberar conversa de outro atendente', async () => {
      await service.liberar(supervisor, CONVERSA);

      expect(conversa.update).toHaveBeenCalled();
    });

    it('recusa conversa que nao esta em atendimento', async () => {
      conversa.findUnique.mockResolvedValue(conversaBase());

      await expect(service.liberar(atendente, CONVERSA)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  describe('transferir (ETP8)', () => {
    beforeEach(() => {
      conversa.findUnique.mockResolvedValue(
        conversaBase({
          status: StatusConversa.EM_ATENDIMENTO,
          atendenteId: atendente.id,
        }),
      );
      usuario.findFirst.mockResolvedValue({
        id: 'usuario-3',
        email: 'bia@clinica.local',
      });
    });

    it('troca o atendente e reinicia o prazo de 15 minutos', async () => {
      await service.transferir(supervisor, CONVERSA, 'usuario-3');

      expect(conversa.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            atendenteId: 'usuario-3',
            assumidaEm: expect.any(Date),
            ultimaRespostaAtendenteEm: null,
          }),
        }),
      );
    });

    it('registra quem transferiu e para quem', async () => {
      await service.transferir(supervisor, CONVERSA, 'usuario-3');

      expect(mensagem.create.mock.calls[0][0].data.texto).toContain(
        'bia@clinica.local',
      );
    });

    it('recusa destino que nao atende no WhatsApp', async () => {
      usuario.findFirst.mockResolvedValue(null);

      await expect(
        service.transferir(supervisor, CONVERSA, 'dentista-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('distribuicao automatica (ETP9)', () => {
    it('sugere o atendente online com menos carga', async () => {
      usuario.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
      conversa.count
        .mockResolvedValueOnce(5) // carga de a
        .mockResolvedValueOnce(0) // sugestoes de a
        .mockResolvedValueOnce(2) // carga de b
        .mockResolvedValueOnce(0); // sugestoes de b

      const escolhido = await service.sugerirAtendente(CLINICA, CONVERSA);

      expect(escolhido).toBe('b');
      expect(conversa.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            atendenteSugeridoId: 'b',
            sugeridoEm: expect.any(Date),
          }),
        }),
      );
    });

    it('so considera atendente online e ativo', async () => {
      usuario.findMany.mockResolvedValue([]);

      await service.sugerirAtendente(CLINICA, CONVERSA);

      expect(usuario.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ ativo: true, online: true }),
        }),
      );
    });

    it('sem ninguem online a conversa fica na fila sem sugestao', async () => {
      usuario.findMany.mockResolvedValue([]);

      const escolhido = await service.sugerirAtendente(CLINICA, CONVERSA);

      expect(escolhido).toBeUndefined();
      expect(conversa.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { atendenteSugeridoId: null, sugeridoEm: null },
        }),
      );
    });

    it('ficar offline redistribui as sugestoes pendentes', async () => {
      conversa.findMany.mockResolvedValue([{ id: 'conversa-a' }, { id: 'conversa-b' }]);
      usuario.findMany.mockResolvedValue([]);

      const resultado = await service.definirPresenca(atendente, false);

      expect(usuario.update).toHaveBeenCalledWith({
        where: { id: atendente.id },
        data: { online: false },
      });
      expect(resultado.sugestoesRedistribuidas).toBe(2);
    });

    it('ficar online nao mexe em conversa nenhuma', async () => {
      const resultado = await service.definirPresenca(atendente, true);

      expect(resultado).toEqual({ online: true, sugestoesRedistribuidas: 0 });
      expect(conversa.update).not.toHaveBeenCalled();
    });
  });

  describe('quem deixou de atender (Lote 16)', () => {
    const saiu = { id: 'usuario-1', clinicaId: CLINICA };

    it('o que ela assumiu volta para a fila na hora, com nota e aviso', async () => {
      conversa.findMany
        .mockResolvedValueOnce([
          { id: 'a', cliente: { nome: 'Maria', telefone: '551190000001' } },
          { id: 'b', cliente: { nome: null, telefone: '551190000002' } },
        ])
        .mockResolvedValueOnce([]);

      await expect(
        service.devolverTudoDe(saiu, 'o acesso de Ana foi desativado'),
      ).resolves.toBe(2);

      expect(conversa.findMany.mock.calls[0][0].where).toEqual({
        status: StatusConversa.EM_ATENDIMENTO,
        atendenteId: 'usuario-1',
      });
      expect(conversa.update).toHaveBeenCalledWith({
        where: { id: 'a' },
        data: expect.objectContaining({
          status: StatusConversa.AGUARDANDO,
          atendenteId: null,
        }),
      });
      expect(mensagem.create.mock.calls[0][0].data).toMatchObject({
        conversaId: 'a',
        statusEntrega: StatusEntrega.INTERNA,
        texto:
          'Conversa devolvida à fila: o acesso de Ana foi desativado.',
      });
      expect(realtime.broadcastParaClinica).toHaveBeenCalledWith(
        CLINICA,
        'fila:conversa-liberada',
        {
          conversaId: 'b',
          motivo: 'o acesso de Ana foi desativado',
          nome: '551190000002',
        },
      );
    });

    it('fica fora do ar, e o que era sugerido a ela vai para outra pessoa', async () => {
      conversa.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'c' }]);
      usuario.findMany.mockResolvedValue([
        { id: 'usuario-2', papel: PapelUsuario.ATENDENTE, unidadeIds: [] },
      ]);

      await expect(service.devolverTudoDe(saiu, 'x')).resolves.toBe(0);

      expect(usuario.update).toHaveBeenCalledWith({
        where: { id: 'usuario-1' },
        data: { online: false },
      });
      expect(conversa.update).toHaveBeenCalledWith({
        where: { id: 'c' },
        data: {
          atendenteSugeridoId: 'usuario-2',
          sugeridoEm: expect.any(Date),
        },
      });
      // Sugestao trocada nao e conversa devolvida: ninguem precisa de aviso.
      expect(mensagem.create).not.toHaveBeenCalled();
    });
  });

  describe('paciente que volta (Lote 2)', () => {
    const AGORA = new Date('2026-08-20T12:00:00.000Z');
    const respostaDaAna = {
      usuarioId: 'ana',
      enviadaEm: new Date('2026-08-17T12:10:00.000Z'),
    };

    beforeEach(() => {
      mensagem.findFirst
        .mockResolvedValueOnce(respostaDaAna) // ultima resposta de atendente
        .mockResolvedValueOnce({ enviadaEm: new Date('2026-08-17T12:00:00.000Z') }); // paciente antes dela
      usuario.findFirst.mockResolvedValue({ id: 'ana', nome: 'Ana Paula' });
    });

    it('sugere a quem respondeu da ultima vez e deixa nota', async () => {
      const atendente = await service.sugerirNoRetorno(
        CLINICA,
        CONVERSA,
        'mensagem-nova',
        AGORA,
      );

      expect(atendente).toEqual({ id: 'ana', nome: 'Ana Paula' });
      expect(recursos.ligado).toHaveBeenCalledWith(CLINICA, 'retornoAoAtendente');
      expect(usuario.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 'ana', ativo: true, online: true }),
        }),
      );
      expect(conversa.update).toHaveBeenCalledWith({
        where: { id: CONVERSA },
        data: { atendenteSugeridoId: 'ana', sugeridoEm: AGORA },
      });
      expect(mensagem.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            remetente: RemetenteMensagem.SISTEMA,
            texto: expect.stringContaining('Ana Paula, que atendeu'),
          }),
        }),
      );
    });

    it('com a chave desligada, nao procura ninguem', async () => {
      recursos.ligado.mockResolvedValue(false);

      await expect(
        service.sugerirNoRetorno(CLINICA, CONVERSA, 'mensagem-nova', AGORA),
      ).resolves.toBeUndefined();
      expect(conversa.findUnique).not.toHaveBeenCalled();
    });

    it('paciente que ja esperava resposta nao e retorno', async () => {
      mensagem.findFirst.mockReset();
      mensagem.findFirst
        .mockResolvedValueOnce(respostaDaAna)
        .mockResolvedValueOnce({ enviadaEm: new Date('2026-08-18T09:00:00.000Z') });

      await expect(
        service.sugerirNoRetorno(CLINICA, CONVERSA, 'mensagem-nova', AGORA),
      ).resolves.toBeUndefined();
      expect(conversa.update).not.toHaveBeenCalled();
    });

    it('resposta de mais de 7 dias nao vale', async () => {
      await expect(
        service.sugerirNoRetorno(
          CLINICA,
          CONVERSA,
          'mensagem-nova',
          new Date('2026-08-25T12:10:01.000Z'),
        ),
      ).resolves.toBeUndefined();
    });

    it('quem atendeu fora do ar: fica a sugestao por carga', async () => {
      usuario.findFirst.mockResolvedValue(null);

      await expect(
        service.sugerirNoRetorno(CLINICA, CONVERSA, 'mensagem-nova', AGORA),
      ).resolves.toBeUndefined();
      expect(conversa.update).not.toHaveBeenCalled();
    });

    it('conversa ja com atendente nao muda de mao', async () => {
      conversa.findUnique.mockResolvedValue(
        conversaBase({
          status: StatusConversa.EM_ATENDIMENTO,
          atendenteId: 'outro',
        }),
      );

      await expect(
        service.sugerirNoRetorno(CLINICA, CONVERSA, 'mensagem-nova', AGORA),
      ).resolves.toBeUndefined();
      expect(mensagem.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('auto-liberacao por inatividade (ETP8)', () => {
    const agora = new Date('2026-08-17T13:00:00.000Z');
    const haMuito = new Date('2026-08-17T12:30:00.000Z');
    const agoraMesmo = new Date('2026-08-17T12:58:00.000Z');

    it(`devolve para a fila apos ${MINUTOS_ATE_LIBERAR} minutos sem resposta`, async () => {
      manutencao.conversa.findMany.mockResolvedValue([
        {
          id: CONVERSA,
          clinicaId: CLINICA,
          assumidaEm: haMuito,
          ultimaRespostaAtendenteEm: null,
          cliente: { nome: 'Maria', telefone: '5511970000101' },
        },
      ]);

      const liberadas = await service.liberarInativas(agora);

      expect(liberadas).toBe(1);
      expect(conversa.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: StatusConversa.AGUARDANDO,
            atendenteId: null,
          }),
        }),
      );
      expect(mensagem.create.mock.calls[0][0].data.texto).toContain(
        `${MINUTOS_ATE_LIBERAR} minutos`,
      );
    });

    it('a resposta do atendente reinicia o prazo', async () => {
      manutencao.conversa.findMany.mockResolvedValue([
        {
          id: CONVERSA,
          clinicaId: CLINICA,
          assumidaEm: haMuito,
          ultimaRespostaAtendenteEm: agoraMesmo,
          cliente: { nome: 'Maria', telefone: '5511970000101' },
        },
      ]);

      const liberadas = await service.liberarInativas(agora);

      expect(liberadas).toBe(0);
      expect(conversa.update).not.toHaveBeenCalled();
    });

    it('avisa o painel de cada liberacao', async () => {
      manutencao.conversa.findMany.mockResolvedValue([
        {
          id: CONVERSA,
          clinicaId: CLINICA,
          assumidaEm: haMuito,
          ultimaRespostaAtendenteEm: null,
          cliente: { nome: 'Maria', telefone: '5511970000101' },
        },
      ]);

      await service.liberarInativas(agora);

      expect(realtime.broadcastParaClinica).toHaveBeenCalledWith(
        CLINICA,
        'fila:conversa-liberada',
        expect.objectContaining({ motivo: 'inatividade', nome: 'Maria' }),
      );
    });

    it('varre todas as clinicas, nao so uma', async () => {
      await service.liberarInativas(agora);

      // A busca usa o cliente de manutencao (todas as clinicas, ja decifrado);
      // o escopo por clinica entra na hora de gravar.
      expect(manutencao.conversa.findMany).toHaveBeenCalled();
    });

    it('le pelo cliente que decifra: o aviso nunca leva `enc:v1:`', async () => {
      manutencao.conversa.findMany.mockResolvedValue([
        {
          id: CONVERSA,
          clinicaId: CLINICA,
          assumidaEm: haMuito,
          ultimaRespostaAtendenteEm: null,
          cliente: { nome: 'Maria', telefone: '5511970000101' },
        },
      ]);

      await service.liberarInativas(agora);

      expect(prisma.conversa.findMany).not.toHaveBeenCalled();
      const [, , payload] = realtime.broadcastParaClinica.mock.calls[0];
      expect(payload.nome).not.toContain('enc:v1:');
    });
  });

  describe('listagem', () => {
    it('mostra a fila da mais antiga para a mais nova', async () => {
      conversa.findMany.mockResolvedValue([conversaBase()]);

      const fila = await service.listar(atendente);

      expect(conversa.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { status: StatusConversa.AGUARDANDO },
          orderBy: { ultimaMensagemEm: 'asc' },
        }),
      );
      expect(fila[0]).toMatchObject({
        conversaId: CONVERSA,
        nome: 'Maria',
        origem: 'Orgânico',
        naoLidas: 2,
      });
    });

    it('minhas conversas trazem o tempo restante do prazo', async () => {
      conversa.findMany.mockResolvedValue([
        conversaBase({
          status: StatusConversa.EM_ATENDIMENTO,
          atendenteId: atendente.id,
          assumidaEm: new Date(Date.now() - 5 * 60 * 1000),
        }),
      ]);

      const minhas = await service.minhas(atendente);

      expect(minhas[0].minutosAteLiberar).toBe(MINUTOS_ATE_LIBERAR - 5);
    });
  });

  describe('equipe por unidade (Lote 5)', () => {
    it('a fila de quem atende uma unidade traz so as dela', async () => {
      const soSul = { OR: [{ unidadeId: null }, { unidadeId: { in: ['sul'] } }] };
      unidades.filtroDeConversas.mockResolvedValue(soSul);

      await service.listar(atendente);

      expect(conversa.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { status: StatusConversa.AGUARDANDO, AND: [soSul] },
        }),
      );
    });

    it('nao assume, libera nem transfere conversa de outra unidade', async () => {
      unidades.conferirConversa.mockRejectedValue(
        new NotFoundException('Conversa nao encontrada'),
      );

      await expect(service.assumir(atendente, CONVERSA)).rejects.toThrow(
        NotFoundException,
      );
      await expect(service.liberar(supervisor, CONVERSA)).rejects.toThrow(
        NotFoundException,
      );
      await expect(
        service.transferir(supervisor, CONVERSA, 'usuario-3'),
      ).rejects.toThrow(NotFoundException);
      expect(conversa.update).not.toHaveBeenCalled();
    });

    it('so transfere para quem atende a unidade da conversa', async () => {
      conversa.findUnique.mockResolvedValue(
        conversaBase({ status: StatusConversa.EM_ATENDIMENTO, unidadeId: 'sul' }),
      );
      usuario.findFirst.mockResolvedValue({
        id: 'usuario-3',
        email: 'bia@clinica.local',
        papel: PapelUsuario.ATENDENTE,
        unidadeIds: ['norte'],
      });

      await expect(
        service.transferir(supervisor, CONVERSA, 'usuario-3'),
      ).rejects.toThrow('Essa pessoa não atende a unidade desta conversa');
      expect(conversa.update).not.toHaveBeenCalled();
    });

    it('a sugestao so considera quem atende a unidade da conversa', async () => {
      unidades.unidadeDaConversa.mockResolvedValue('sul');
      usuario.findMany.mockResolvedValue([
        // Primeira em ordem e sem carga: ganharia se a unidade nao contasse.
        { id: 'a-norte', papel: PapelUsuario.ATENDENTE, unidadeIds: ['norte'] },
        { id: 'b-sul', papel: PapelUsuario.ATENDENTE, unidadeIds: ['sul'] },
        { id: 'c-todas', papel: PapelUsuario.ATENDENTE, unidadeIds: [] },
      ]);

      const escolhido = await service.sugerirAtendente(CLINICA, CONVERSA);

      expect(escolhido).toBe('b-sul');
      expect(conversa.count).toHaveBeenCalledTimes(4); // dois candidatos
    });

    it('paciente que volta nao vai para quem deixou de atender a unidade', async () => {
      conversa.findUnique.mockResolvedValue(
        conversaBase({
          status: StatusConversa.AGUARDANDO,
          atendenteId: null,
          unidadeId: 'sul',
        }),
      );
      mensagem.findFirst
        .mockResolvedValueOnce({
          usuarioId: 'ana',
          enviadaEm: new Date('2026-08-17T12:10:00.000Z'),
        })
        .mockResolvedValueOnce(null);
      usuario.findFirst.mockResolvedValue({
        id: 'ana',
        nome: 'Ana Paula',
        papel: PapelUsuario.ATENDENTE,
        unidadeIds: ['norte'],
      });

      await expect(
        service.sugerirNoRetorno(
          CLINICA,
          CONVERSA,
          'mensagem-nova',
          new Date('2026-08-20T12:00:00.000Z'),
        ),
      ).resolves.toBeUndefined();
      expect(conversa.update).not.toHaveBeenCalled();
    });
  });
});
