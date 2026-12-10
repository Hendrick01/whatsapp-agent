import {
  RemetenteMensagem,
  StatusEntrega,
  TipoMensagem,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import {
  EnvioService,
  ForaDaJanelaDe24hError,
  LadoALadoError,
} from './envio.service';
import { MetaApiClient } from './meta-api.client';

const CLINICA = 'clinica-1';
const CONVERSA = 'conversa-1';
const TELEFONE = '5511987654321';

describe('EnvioService', () => {
  const conversa = { findUnique: jest.fn(), update: jest.fn() };
  const mensagem = { create: jest.fn(), update: jest.fn() };
  const escopado = { conversa, mensagem };
  const prisma = { paraClinica: jest.fn(() => escopado) };
  const meta = {
    enviarTexto: jest.fn(),
    enviarBotoes: jest.fn(),
    enviarLista: jest.fn(),
    enviarTemplate: jest.fn(),
    subirMidia: jest.fn(),
    enviarMidia: jest.fn(),
  };
  const realtime = { broadcastParaClinica: jest.fn() };

  let service: EnvioService;

  function conversaCom(
    ultimaMensagemClienteEm: Date | null,
    ladoALadoDesde: Date | null = null,
  ): void {
    conversa.findUnique.mockResolvedValue({
      id: CONVERSA,
      ultimaMensagemClienteEm,
      cliente: { telefone: TELEFONE },
      clinica: { ladoALadoDesde },
    });
  }

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.paraClinica.mockReturnValue(escopado);
    conversaCom(new Date(Date.now() - 60 * 60 * 1000));
    conversa.update.mockResolvedValue({});
    mensagem.create.mockResolvedValue({ id: 'mensagem-1' });
    mensagem.update.mockResolvedValue({});
    meta.enviarTexto.mockResolvedValue({
      waMessageId: 'wamid.SAIU',
      simulado: false,
    });
    meta.enviarLista.mockResolvedValue({
      waMessageId: 'wamid.LISTA',
      simulado: false,
    });
    meta.enviarTemplate.mockResolvedValue({
      waMessageId: 'wamid.TEMPLATE',
      simulado: false,
    });

    service = new EnvioService(
      prisma as unknown as PrismaService,
      meta as unknown as MetaApiClient,
      realtime as unknown as RealtimeGateway,
    );
  });

  it('grava a mensagem antes de enviar e conclui com o id da Meta', async () => {
    const ordem: string[] = [];
    mensagem.create.mockImplementation(async () => {
      ordem.push('grava');
      return { id: 'mensagem-1' };
    });
    meta.enviarTexto.mockImplementation(async () => {
      ordem.push('envia');
      return { waMessageId: 'wamid.SAIU', simulado: false };
    });

    const resultado = await service.enviarTexto(CLINICA, CONVERSA, 'Bom dia!');

    expect(ordem).toEqual(['grava', 'envia']);
    expect(resultado.waMessageId).toBe('wamid.SAIU');
    expect(mensagem.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          clinicaId: CLINICA,
          conversaId: CONVERSA,
          remetente: RemetenteMensagem.BOT,
          tipo: TipoMensagem.TEXTO,
          texto: 'Bom dia!',
          statusEntrega: StatusEntrega.PENDENTE,
        }),
      }),
    );
    expect(mensagem.update).toHaveBeenCalledWith({
      where: { id: 'mensagem-1' },
      data: {
        waMessageId: 'wamid.SAIU',
        statusEntrega: StatusEntrega.ENVIADA,
      },
    });
  });

  it('atualiza a ultima mensagem da conversa sem reabrir a janela de 24h', async () => {
    await service.enviarTexto(CLINICA, CONVERSA, 'Bom dia!');

    const { data } = conversa.update.mock.calls[0][0];
    expect(data.ultimaMensagemEm).toEqual(expect.any(Date));
    expect(data.ultimaMensagemClienteEm).toBeUndefined();
  });

  it('resposta do atendente encerra a espera e zera os avisos (Lote 2)', async () => {
    await service.enviarTexto(CLINICA, CONVERSA, 'Ola', {
      remetente: RemetenteMensagem.ATENDENTE,
      usuarioId: 'usuario-7',
    });

    expect(conversa.update.mock.calls[0][0].data).toMatchObject({
      esperaDesde: null,
      alertaSemRespostaEm: null,
      alertaSupervisaoEm: null,
    });
  });

  it('mensagem do bot nao conta como resposta: a espera continua', async () => {
    await service.enviarTexto(CLINICA, CONVERSA, 'Ja te transfiro');

    expect(conversa.update.mock.calls[0][0].data).not.toHaveProperty(
      'esperaDesde',
    );
  });

  it('envio que falha nao encerra a espera', async () => {
    meta.enviarTexto.mockRejectedValue(new Error('131047 fora da janela'));

    await expect(
      service.enviarTexto(CLINICA, CONVERSA, 'Ola', {
        remetente: RemetenteMensagem.ATENDENTE,
      }),
    ).rejects.toThrow();
    expect(conversa.update).not.toHaveBeenCalled();
  });

  it('marca a mensagem como FALHOU quando a Meta recusa, e propaga', async () => {
    meta.enviarTexto.mockRejectedValue(new Error('131047 fora da janela'));

    await expect(
      service.enviarTexto(CLINICA, CONVERSA, 'Bom dia!'),
    ).rejects.toThrow('131047');

    expect(mensagem.update).toHaveBeenCalledWith({
      where: { id: 'mensagem-1' },
      data: {
        statusEntrega: StatusEntrega.FALHOU,
        erro: '131047 fora da janela',
      },
    });
    expect(realtime.broadcastParaClinica).not.toHaveBeenCalled();
  });

  it('recusa texto livre fora da janela de 24h, sem chamar a Meta', async () => {
    conversaCom(new Date(Date.now() - 25 * 60 * 60 * 1000));

    await expect(
      service.enviarTexto(CLINICA, CONVERSA, 'Oi, tudo bem?'),
    ).rejects.toBeInstanceOf(ForaDaJanelaDe24hError);

    expect(meta.enviarTexto).not.toHaveBeenCalled();
    expect(mensagem.create).not.toHaveBeenCalled();
  });

  it('recusa texto livre quando o cliente nunca escreveu', async () => {
    conversaCom(null);

    await expect(
      service.enviarTexto(CLINICA, CONVERSA, 'Oi'),
    ).rejects.toBeInstanceOf(ForaDaJanelaDe24hError);
  });

  it('template passa mesmo fora da janela (ETP2)', async () => {
    conversaCom(new Date(Date.now() - 48 * 60 * 60 * 1000));

    const resultado = await service.enviarTemplate(CLINICA, CONVERSA, {
      nome: 'lembrete_consulta',
      parametros: ['Maria', 'amanhã às 14h'],
    });

    expect(resultado.waMessageId).toBe('wamid.TEMPLATE');
    expect(meta.enviarTemplate).toHaveBeenCalledWith(
      CLINICA,
      TELEFONE,
      'lembrete_consulta',
      'pt_BR',
      ['Maria', 'amanhã às 14h'],
    );
    expect(mensagem.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ tipo: TipoMensagem.TEMPLATE }),
      }),
    );
  });

  it('registra lista interativa como INTERATIVO com o texto do corpo', async () => {
    await service.enviarLista(CLINICA, CONVERSA, 'Qual servico?', 'Ver', [
      { id: 'a', titulo: 'A' },
    ]);

    expect(mensagem.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tipo: TipoMensagem.INTERATIVO,
          texto: 'Qual servico?',
        }),
      }),
    );
  });

  describe('midia do atendente (Lote 2)', () => {
    const foto = {
      conteudo: Buffer.from([0xff, 0xd8, 0xff]),
      mime: 'image/jpeg',
      nome: 'raio-x.jpg',
      tipo: TipoMensagem.IMAGEM,
      tipoNaMeta: 'image' as const,
      caminho: 'clinica-1/2026-08/x.jpg',
    };

    beforeEach(() => {
      meta.subirMidia.mockResolvedValue({ mediaId: 'media-42', simulada: false });
      meta.enviarMidia.mockResolvedValue({
        waMessageId: 'wamid.FOTO',
        simulado: false,
      });
    });

    it('grava a mensagem com o arquivo antes de subir, e manda pelo id', async () => {
      await service.enviarMidia(CLINICA, CONVERSA, foto, 'Segue', {
        remetente: RemetenteMensagem.ATENDENTE,
        usuarioId: 'usuario-7',
      });

      expect(mensagem.create.mock.calls[0][0].data).toMatchObject({
        tipo: TipoMensagem.IMAGEM,
        texto: 'Segue',
        arquivoUrl: 'clinica-1/2026-08/x.jpg',
        arquivoMime: 'image/jpeg',
        arquivoNome: 'raio-x.jpg',
        statusEntrega: StatusEntrega.PENDENTE,
      });
      expect(meta.subirMidia).toHaveBeenCalledWith(
        CLINICA,
        foto.conteudo,
        'image/jpeg',
        'raio-x.jpg',
      );
      expect(meta.enviarMidia).toHaveBeenCalledWith(
        CLINICA,
        TELEFONE,
        'image',
        'media-42',
        { legenda: 'Segue', nomeDoArquivo: 'raio-x.jpg' },
      );
      expect(mensagem.update).toHaveBeenCalledWith({
        where: { id: 'mensagem-1' },
        data: { waMessageId: 'wamid.FOTO', statusEntrega: StatusEntrega.ENVIADA },
      });
    });

    it('upload recusado deixa a mensagem como FALHOU, com o motivo', async () => {
      meta.subirMidia.mockRejectedValue(new Error('131053 Media upload error'));

      await expect(
        service.enviarMidia(CLINICA, CONVERSA, foto, undefined),
      ).rejects.toThrow('131053');

      expect(meta.enviarMidia).not.toHaveBeenCalled();
      expect(mensagem.update).toHaveBeenCalledWith({
        where: { id: 'mensagem-1' },
        data: {
          statusEntrega: StatusEntrega.FALHOU,
          erro: '131053 Media upload error',
        },
      });
    });

    it('fora da janela de 24h nem sobe o arquivo', async () => {
      conversaCom(new Date(Date.now() - 25 * 60 * 60 * 1000));

      await expect(
        service.enviarMidia(CLINICA, CONVERSA, foto, undefined),
      ).rejects.toBeInstanceOf(ForaDaJanelaDe24hError);
      expect(meta.subirMidia).not.toHaveBeenCalled();
      expect(mensagem.create).not.toHaveBeenCalled();
    });
  });

  it('guarda o atendente que enviou, para as metricas da ETP12', async () => {
    await service.enviarTexto(CLINICA, CONVERSA, 'Ola', {
      remetente: RemetenteMensagem.ATENDENTE,
      usuarioId: 'usuario-7',
    });

    expect(mensagem.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          remetente: RemetenteMensagem.ATENDENTE,
          usuarioId: 'usuario-7',
        }),
      }),
    );
  });

  it('avisa o painel do envio', async () => {
    await service.enviarTexto(CLINICA, CONVERSA, 'Bom dia!');

    expect(realtime.broadcastParaClinica).toHaveBeenCalledWith(
      CLINICA,
      'atendimento:mensagem-enviada',
      expect.objectContaining({ conversaId: CONVERSA, texto: 'Bom dia!' }),
    );
  });

  it('falha claramente quando a conversa nao existe', async () => {
    conversa.findUnique.mockResolvedValue(null);

    await expect(service.enviarTexto(CLINICA, CONVERSA, 'Oi')).rejects.toThrow(
      /nao encontrada/,
    );
  });
  describe('lado a lado com a plataforma anterior (Lote 10)', () => {
    const DESDE = new Date('2026-12-01T12:00:00Z');

    beforeEach(() => conversaCom(new Date(Date.now() - 60 * 60 * 1000), DESDE));

    it('bot nao envia: recusa antes de gravar e sem chamar a Meta', async () => {
      await expect(service.enviarTexto(CLINICA, CONVERSA, 'Oi!')).rejects.toBeInstanceOf(
        LadoALadoError,
      );
      expect(mensagem.create).not.toHaveBeenCalled();
      expect(meta.enviarTexto).not.toHaveBeenCalled();
    });

    it('automacao (template do sistema) tambem nao', async () => {
      await expect(
        service.enviarTemplate(
          CLINICA,
          CONVERSA,
          { nome: 'lembrete_consulta' },
          { remetente: RemetenteMensagem.SISTEMA },
        ),
      ).rejects.toBeInstanceOf(LadoALadoError);
      expect(meta.enviarTemplate).not.toHaveBeenCalled();
    });

    it('a equipe envia normalmente', async () => {
      await service.enviarTexto(CLINICA, CONVERSA, 'Bom dia!', {
        remetente: RemetenteMensagem.ATENDENTE,
        usuarioId: 'ana',
      });

      expect(meta.enviarTexto).toHaveBeenCalledWith(CLINICA, TELEFONE, 'Bom dia!');
    });
  });
});
