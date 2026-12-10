import { AssistenteService } from '../assistente/assistente.service';
import {
  BadRequestException,
  ForbiddenException,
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
import { ArquivoDoUpload } from '../midia/envio-de-midia';
import { MidiaService } from '../midia/midia.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { UnidadesService } from '../unidades/unidades.service';
import { RecursosService } from '../recursos/recursos.service';
import { TemplatesService } from '../templates/templates.service';
import {
  EnvioService,
  ForaDaJanelaDe24hError,
} from '../whatsapp/envio.service';
import { ConversasService } from './conversas.service';
import { VERSAO_DO_CONSENTIMENTO } from '../atendimento/triagem.mensagens';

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
  const conversa = { findMany: jest.fn(), findFirst: jest.fn(), update: jest.fn() };
  const mensagem = { findMany: jest.fn(), findUnique: jest.fn() };
  const cliente = { update: jest.fn() };
  const agendamento = { findFirst: jest.fn() };
  const usuario = { findUnique: jest.fn() };
  const mensagemImportada = {
    count: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn(),
  };
  const escopado = {
    conversa,
    mensagem,
    cliente,
    agendamento,
    usuario,
    mensagemImportada,
  };
  const prisma = { paraClinica: jest.fn(() => escopado) };
  const envio = {
    enviarTexto: jest.fn(),
    enviarTemplate: jest.fn(),
    enviarMidia: jest.fn(),
  };
  const realtime = { broadcastParaClinica: jest.fn() };
  const templates = { buscar: jest.fn() };
  const recursos = { ligado: jest.fn() };
  const midia = { armazenarEnviada: jest.fn(), descartarEnviada: jest.fn() };
  const assistente = { registrarResposta: jest.fn() };
  const unidades = { filtroDeConversas: jest.fn() };

  let service: ConversasService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.paraClinica.mockReturnValue(escopado);
    conversa.findMany.mockResolvedValue([conversaBase()]);
    conversa.findFirst.mockResolvedValue(conversaBase());
    conversa.update.mockResolvedValue({});
    mensagem.findMany.mockResolvedValue([]);
    mensagem.findUnique.mockResolvedValue({ id: 'mensagem-1' });
    cliente.update.mockResolvedValue({});
    agendamento.findFirst.mockResolvedValue(null);
    mensagemImportada.count.mockResolvedValue(0);
    // Sem unidade marcada: ve todas, como antes do Lote 5.
    unidades.filtroDeConversas.mockResolvedValue(null);
    envio.enviarTexto.mockResolvedValue({
      waMessageId: 'wamid.SAIU',
      simulado: true,
    });
    envio.enviarTemplate.mockResolvedValue({
      waMessageId: 'wamid.TEMPLATE',
      simulado: true,
    });

    service = new ConversasService(
      prisma as unknown as PrismaService,
      envio as unknown as EnvioService,
      realtime as unknown as RealtimeGateway,
      templates as unknown as TemplatesService,
      recursos as unknown as RecursosService,
      midia as unknown as MidiaService,
      assistente as unknown as AssistenteService,
      unidades as unknown as UnidadesService,
    );
    recursos.ligado.mockResolvedValue(false);
    envio.enviarMidia.mockResolvedValue({
      waMessageId: 'wamid.MIDIA',
      simulado: true,
    });
    midia.armazenarEnviada.mockResolvedValue('clinica-1/2026-08/x.jpg');
    midia.descartarEnviada.mockResolvedValue(undefined);
    usuario.findUnique.mockResolvedValue({ nome: 'Ana Paula Souza' });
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

    it('nota interna nao entra na previa da lista (Lote 4)', async () => {
      await service.listar(ana);

      const { mensagens } = conversa.findMany.mock.calls[0][0].include;
      expect(mensagens.where).toEqual({
        statusEntrega: { not: StatusEntrega.INTERNA },
      });
      expect(mensagens).toMatchObject({
        orderBy: { enviadaEm: 'desc' },
        take: 1,
      });
    });

    it('conversa sem mensagem nenhuma nao quebra a lista', async () => {
      conversa.findMany.mockResolvedValue([conversaBase({ mensagens: [] })]);

      const [item] = await service.listar(ana);

      expect(item.ultimaMensagem).toBeNull();
    });
  });

  describe('antes da troca (Lote 10)', () => {
    it('devolve as mais recentes em ordem de leitura', async () => {
      mensagemImportada.count.mockResolvedValue(2);
      mensagemImportada.findMany.mockResolvedValue([
        { id: 'm2', doCliente: false, autor: 'Carla', texto: 'Claro!', enviadaEm: new Date('2026-11-05T13:02:00Z') },
        { id: 'm1', doCliente: true, autor: null, texto: 'Oi', enviadaEm: new Date('2026-11-05T13:00:00Z') },
      ]);
      mensagemImportada.findFirst.mockResolvedValue({
        importacao: { origem: 'Kommo' },
      });

      const antes = await service.antesDaTroca(ana, CONVERSA);

      expect(mensagemImportada.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { clienteId: 'cliente-1' },
          orderBy: { enviadaEm: 'desc' },
          take: 500,
        }),
      );
      expect(antes.total).toBe(2);
      expect(antes.origem).toBe('Kommo');
      expect(antes.mensagens.map((m) => m.id)).toEqual(['m1', 'm2']);
    });

    it('conversa de outra unidade da 404, sem mostrar o historico', async () => {
      conversa.findFirst.mockResolvedValue(null);

      await expect(service.antesDaTroca(ana, CONVERSA)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(mensagemImportada.findMany).not.toHaveBeenCalled();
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
      conversa.findFirst.mockResolvedValue(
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

      conversa.findFirst.mockResolvedValue(
        conversaBase({
          ultimaMensagemClienteEm: new Date(Date.now() - 25 * 60 * 60 * 1000),
        }),
      );

      expect((await service.detalhar(ana, CONVERSA)).dentroDaJanela).toBe(false);
    });

    it('sem historico de outra plataforma, antesDaTroca e nulo', async () => {
      expect((await service.detalhar(ana, CONVERSA)).antesDaTroca).toBeNull();
    });

    it('conta o historico de outra plataforma e diz de onde veio (Lote 10)', async () => {
      mensagemImportada.count.mockResolvedValue(42);
      mensagemImportada.findFirst.mockResolvedValue({
        importacao: { origem: 'Kommo' },
      });

      const detalhe = await service.detalhar(ana, CONVERSA);

      expect(mensagemImportada.count).toHaveBeenCalledWith({
        where: { clienteId: 'cliente-1' },
      });
      expect(detalhe.antesDaTroca).toEqual({ mensagens: 42, origem: 'Kommo' });
    });

    it('conversa inexistente devolve 404', async () => {
      conversa.findFirst.mockResolvedValue(null);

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

  describe('midia do atendente (Lote 2)', () => {
    const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const foto = (parcial: Partial<ArquivoDoUpload> = {}): ArquivoDoUpload => ({
      buffer: JPEG,
      mimetype: 'image/jpeg',
      originalname: 'raio-x.jpg',
      size: JPEG.byteLength,
      ...parcial,
    });

    it('grava o arquivo e manda pela Meta como ATENDENTE', async () => {
      const resultado = await service.responderComMidia(
        ana,
        CONVERSA,
        foto(),
        '  Segue o raio-x  ',
      );

      expect(midia.armazenarEnviada).toHaveBeenCalledWith(
        CLINICA,
        JPEG,
        'image/jpeg',
      );
      expect(envio.enviarMidia).toHaveBeenCalledWith(
        CLINICA,
        CONVERSA,
        {
          conteudo: JPEG,
          mime: 'image/jpeg',
          nome: 'raio-x.jpg',
          tipo: TipoMensagem.IMAGEM,
          tipoNaMeta: 'image',
          caminho: 'clinica-1/2026-08/x.jpg',
        },
        'Segue o raio-x',
        { remetente: RemetenteMensagem.ATENDENTE, usuarioId: ana.id },
      );
      expect(resultado.waMessageId).toBe('wamid.MIDIA');
    });

    it('com a chave ligada, o nome vai na legenda, mesmo sem texto', async () => {
      recursos.ligado.mockResolvedValue(true);

      await service.responderComMidia(ana, CONVERSA, foto());

      expect(envio.enviarMidia.mock.calls[0][3]).toBe('*Ana:*');
    });

    it('audio nao leva legenda, nem a do nome', async () => {
      recursos.ligado.mockResolvedValue(true);
      const ogg = Buffer.from('OggS\u0000\u0002', 'latin1');

      await service.responderComMidia(
        ana,
        CONVERSA,
        foto({ buffer: ogg, mimetype: 'audio/ogg', originalname: 'a.ogg' }),
      );

      expect(envio.enviarMidia.mock.calls[0][2].tipoNaMeta).toBe('audio');
      expect(envio.enviarMidia.mock.calls[0][3]).toBeUndefined();

      await expect(
        service.responderComMidia(
          ana,
          CONVERSA,
          foto({ buffer: ogg, mimetype: 'audio/ogg' }),
          'escuta isso',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('recusa tipo que o WhatsApp nao aceita', async () => {
      await expect(
        service.responderComMidia(
          ana,
          CONVERSA,
          foto({ mimetype: 'image/gif', originalname: 'a.gif' }),
        ),
      ).rejects.toBeInstanceOf(UnsupportedMediaTypeException);
      expect(midia.armazenarEnviada).not.toHaveBeenCalled();
    });

    it('recusa imagem acima dos 5 MB da Meta', async () => {
      await expect(
        service.responderComMidia(
          ana,
          CONVERSA,
          foto({ size: 6 * 1024 * 1024 }),
        ),
      ).rejects.toBeInstanceOf(PayloadTooLargeException);
    });

    it('recusa conteudo que nao bate com o tipo declarado', async () => {
      await expect(
        service.responderComMidia(
          ana,
          CONVERSA,
          foto({ buffer: Buffer.from('<html><script>') }),
        ),
      ).rejects.toBeInstanceOf(UnsupportedMediaTypeException);
      expect(envio.enviarMidia).not.toHaveBeenCalled();
    });

    it('recusa quem nao assumiu a conversa', async () => {
      conversa.findFirst.mockResolvedValue(
        conversaBase({ atendenteId: 'outro-atendente' }),
      );

      await expect(
        service.responderComMidia(ana, CONVERSA, foto()),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(midia.armazenarEnviada).not.toHaveBeenCalled();
    });

    it('sem arquivo, 400', async () => {
      await expect(
        service.responderComMidia(ana, CONVERSA, undefined),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('fora da janela de 24h, apaga o arquivo e explica o caminho', async () => {
      envio.enviarMidia.mockRejectedValue(new ForaDaJanelaDe24hError(CONVERSA));

      await expect(
        service.responderComMidia(ana, CONVERSA, foto()),
      ).rejects.toThrow('template aprovado');
      expect(midia.descartarEnviada).toHaveBeenCalledWith(
        'clinica-1/2026-08/x.jpg',
      );
    });

    it('conserta o nome que o multer leu como latin1', async () => {
      await service.responderComMidia(
        ana,
        CONVERSA,
        foto({
          buffer: Buffer.from('%PDF-1.7'),
          mimetype: 'application/pdf',
          originalname: Buffer.from('orçamento.pdf', 'utf8').toString('latin1'),
        }),
      );

      expect(envio.enviarMidia.mock.calls[0][2]).toMatchObject({
        nome: 'orçamento.pdf',
        tipoNaMeta: 'document',
      });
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

    it('com a chave ligada, assina com o primeiro nome do atendente (Lote 2)', async () => {
      recursos.ligado.mockResolvedValue(true);

      await service.responder(ana, CONVERSA, 'Bom dia!');

      expect(recursos.ligado).toHaveBeenCalledWith(CLINICA, 'nomeDoAtendente');
      expect(envio.enviarTexto).toHaveBeenCalledWith(
        CLINICA,
        CONVERSA,
        '*Ana:*\nBom dia!',
        { remetente: RemetenteMensagem.ATENDENTE, usuarioId: ana.id },
      );
    });

    it('liga a resposta a sugestao do assistente, sem a assinatura (Lote 3)', async () => {
      recursos.ligado.mockResolvedValue(true);

      await service.responder(ana, CONVERSA, 'Bom dia!', 'sugestao-1');

      expect(assistente.registrarResposta).toHaveBeenCalledWith(
        CLINICA,
        CONVERSA,
        'Bom dia!',
        'sugestao-1',
      );
    });

    it('com a chave desligada, nem procura o nome', async () => {
      await service.responder(ana, CONVERSA, 'Bom dia!');

      expect(usuario.findUnique).not.toHaveBeenCalled();
    });

    it('recusa quem nao assumiu a conversa (exclusividade da ETP8)', async () => {
      conversa.findFirst.mockResolvedValue(
        conversaBase({ atendenteId: 'outro-atendente' }),
      );

      await expect(
        service.responder(ana, CONVERSA, 'Bom dia!'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(envio.enviarTexto).not.toHaveBeenCalled();
    });

    it('recusa responder conversa que ninguem assumiu', async () => {
      conversa.findFirst.mockResolvedValue(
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

    it('registro manual do consentimento grava a versao do texto em uso (Lote 7)', async () => {
      await service.atualizarCliente(ana, CONVERSA, { consentimento: true });

      expect(cliente.update).toHaveBeenCalledWith({
        where: { id: 'cliente-1' },
        data: {
          consentimentoEm: expect.any(Date),
          consentimentoVersao: VERSAO_DO_CONSENTIMENTO,
          consentimentoRecusadoEm: null,
        },
      });
    });

    it('texto em branco limpa o campo em vez de gravar string vazia', async () => {
      await service.atualizarCliente(ana, CONVERSA, { observacoes: '   ' });

      expect(cliente.update.mock.calls[0][0].data.observacoes).toBeNull();
    });

    it('atendente que nao assumiu nao edita o cadastro', async () => {
      conversa.findFirst.mockResolvedValue(
        conversaBase({ atendenteId: 'outro-atendente' }),
      );

      await expect(
        service.atualizarCliente(ana, CONVERSA, { observacoes: 'x' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('supervisao edita mesmo sem ter assumido', async () => {
      conversa.findFirst.mockResolvedValue(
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

  describe('texto livre fora da janela de 24h (ETP2)', () => {
    it('vira 400 com o caminho certo, e nao 500', async () => {
      // Antes da Fase 14.5 o erro subia cru e o painel mostrava "Erro 500".
      envio.enviarTexto.mockRejectedValue(
        new ForaDaJanelaDe24hError(CONVERSA),
      );

      await expect(service.responder(ana, CONVERSA, 'oi')).rejects.toThrow(
        /responda com um template aprovado/,
      );
      await expect(service.responder(ana, CONVERSA, 'oi')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('outra falha de envio continua subindo como esta', async () => {
      envio.enviarTexto.mockRejectedValue(new Error('rede caiu'));

      await expect(service.responder(ana, CONVERSA, 'oi')).rejects.toThrow(
        'rede caiu',
      );
    });
  });

  describe('envio de template (ETP2, Fase 14.5)', () => {
    const template = {
      id: 'template-1',
      nome: 'lembrete_consulta',
      metaTemplateName: null,
      idioma: 'pt_BR',
      status: StatusAprovacaoMeta.APROVADO,
      texto: 'Olá, {{1}}! Consulta amanhã, {{2}}, na {{3}}.',
    };

    beforeEach(() => {
      templates.buscar.mockResolvedValue(template);
    });

    it('envia com os valores na ordem e devolve a previa preenchida', async () => {
      const resultado = await service.enviarTemplate(ana, CONVERSA, 'template-1', [
        'Marina',
        'terça às 14h',
        'Clínica Modelo',
      ]);

      expect(envio.enviarTemplate).toHaveBeenCalledWith(
        CLINICA,
        CONVERSA,
        {
          nome: 'lembrete_consulta',
          idioma: 'pt_BR',
          parametros: ['Marina', 'terça às 14h', 'Clínica Modelo'],
        },
        { remetente: RemetenteMensagem.ATENDENTE, usuarioId: ana.id },
      );
      expect(resultado.texto).toBe(
        'Olá, Marina! Consulta amanhã, terça às 14h, na Clínica Modelo.',
      );
    });

    it('usa o nome registrado na Meta quando ele existe', async () => {
      templates.buscar.mockResolvedValue({
        ...template,
        metaTemplateName: 'lembrete_consulta_v2',
      });

      await service.enviarTemplate(ana, CONVERSA, 'template-1', ['a', 'b', 'c']);

      expect(envio.enviarTemplate.mock.calls[0][2].nome).toBe(
        'lembrete_consulta_v2',
      );
    });

    it('recusa template ainda nao aprovado na Meta', async () => {
      templates.buscar.mockResolvedValue({
        ...template,
        status: StatusAprovacaoMeta.PENDENTE,
      });

      await expect(
        service.enviarTemplate(ana, CONVERSA, 'template-1', ['a', 'b', 'c']),
      ).rejects.toThrow(/nao esta aprovado/);
      expect(envio.enviarTemplate).not.toHaveBeenCalled();
    });

    it('recusa quantidade de valores diferente da do texto', async () => {
      await expect(
        service.enviarTemplate(ana, CONVERSA, 'template-1', ['a', 'b']),
      ).rejects.toThrow(/precisa de 3 valor\(es\), mas vieram 2/);
      expect(envio.enviarTemplate).not.toHaveBeenCalled();
    });

    it('recusa campo em branco antes de a Meta recusar sem dizer qual', async () => {
      await expect(
        service.enviarTemplate(ana, CONVERSA, 'template-1', ['a', '  ', 'c']),
      ).rejects.toThrow(/Preencha todos os campos/);
    });

    it('so quem assumiu envia, como no texto livre', async () => {
      conversa.findFirst.mockResolvedValue(
        conversaBase({ atendenteId: 'outro-atendente' }),
      );

      await expect(
        service.enviarTemplate(ana, CONVERSA, 'template-1', ['a', 'b', 'c']),
      ).rejects.toThrow(ForbiddenException);
    });

    it('nao bloqueia envio dentro da janela de 24h', async () => {
      // A Meta permite, e ha caso legitimo (reenviar confirmacao formal). Quem
      // decide mostrar o botao ou nao e a interface.
      conversa.findFirst.mockResolvedValue(
        conversaBase({ ultimaMensagemClienteEm: new Date() }),
      );

      await expect(
        service.enviarTemplate(ana, CONVERSA, 'template-1', ['a', 'b', 'c']),
      ).resolves.toMatchObject({ waMessageId: 'wamid.TEMPLATE' });
    });
  });

  describe('equipe por unidade (Lote 5)', () => {
    const SO_SUL = { OR: [{ unidadeId: null }, { unidadeId: { in: ['sul'] } }] };

    beforeEach(() => unidades.filtroDeConversas.mockResolvedValue(SO_SUL));

    it('a lista traz so as conversas das unidades de quem pede, com o nome da unidade', async () => {
      conversa.findMany.mockResolvedValue([
        conversaBase({ unidade: { nome: 'Zona Sul' } }),
      ]);

      const lista = await service.listar(ana);

      expect(unidades.filtroDeConversas).toHaveBeenCalledWith(ana);
      expect(conversa.findMany.mock.calls[0][0].where).toEqual({
        status: { not: StatusConversa.ENCERRADA },
        AND: [SO_SUL],
      });
      expect(lista[0].unidade).toBe('Zona Sul');
    });

    it('conversa de outra unidade da 404, no detalhe e no envio', async () => {
      conversa.findFirst.mockResolvedValue(null);

      await expect(service.detalhar(ana, CONVERSA)).rejects.toThrow(
        NotFoundException,
      );
      expect(conversa.findFirst.mock.calls[0][0].where).toEqual({
        id: CONVERSA,
        AND: [SO_SUL],
      });

      await expect(service.responder(ana, CONVERSA, 'Oi')).rejects.toThrow(
        NotFoundException,
      );
      await expect(service.mensagens(ana, CONVERSA)).rejects.toThrow(
        NotFoundException,
      );
      expect(envio.enviarTexto).not.toHaveBeenCalled();
      expect(mensagem.findMany).not.toHaveBeenCalled();
    });

    it('o detalhe mostra a unidade', async () => {
      conversa.findFirst.mockResolvedValue(
        conversaBase({ unidade: { id: 'sul', nome: 'Zona Sul' } }),
      );

      const detalhe = await service.detalhar(ana, CONVERSA);

      expect(detalhe.unidade).toEqual({ id: 'sul', nome: 'Zona Sul' });
    });
  });
});
