import { AssistenteFilaService } from '../assistente/assistente-fila.service';
import { EtapaBot, StatusConversa, TipoMensagem } from '@prisma/client';
import { EventoMensagemRecebida } from '../whatsapp/payload';
import { FilaService } from '../fila/fila.service';
import { MidiaQueueService } from '../midia/midia-queue.service';
import { ROTEIRO_PADRAO } from '../roteiro/roteiro';
import { RoteiroService } from '../roteiro/roteiro.service';
import { EnvioService } from '../whatsapp/envio.service';
import { EntradaService } from './entrada.service';
import { IdentificacaoService } from './identificacao.service';
import { TriagemService } from './triagem.service';
import { RecursosService } from '../recursos/recursos.service';

const CLINICA = 'clinica-1';

const evento: EventoMensagemRecebida = {
  tipo: 'MENSAGEM_RECEBIDA',
  chaveDedup: 'msg:wamid.X',
  waMessageId: 'wamid.X',
  telefone: '5511987654321',
  tipoMensagem: TipoMensagem.TEXTO,
  texto: 'Oi',
  enviadaEm: new Date('2026-08-17T12:00:00.000Z'),
  payload: {},
};

function identificacaoCom(
  parcial: Partial<{
    duplicada: boolean;
    statusConversa: StatusConversa;
    novaConversa: boolean;
  }> = {},
) {
  return {
    clienteId: 'cliente-1',
    conversaId: 'conversa-1',
    mensagemId: 'mensagem-1',
    duplicada: false,
    novoCliente: true,
    recorrente: false,
    novaConversa: true,
    statusConversa: StatusConversa.BOT,
    origem: { rotulo: 'Orgânico', fonte: 'ORGANICO' as const, canal: 'ORGANICO' as never },
    ...parcial,
  };
}

describe('EntradaService', () => {
  const identificacao = { processarMensagem: jest.fn() };
  const triagem = { processar: jest.fn(), avisarSeFechado: jest.fn() };
  const fila = { sugerirAtendente: jest.fn(), sugerirNoRetorno: jest.fn() };
  const midia = { enfileirar: jest.fn() };
  const envio = { enviarTexto: jest.fn() };
  const roteiro = { doBot: jest.fn() };
  const assistente = { enfileirarSeLigado: jest.fn() };
  const recursos = { ladoALado: jest.fn() };

  const service = new EntradaService(
    identificacao as unknown as IdentificacaoService,
    triagem as unknown as TriagemService,
    fila as unknown as FilaService,
    midia as unknown as MidiaQueueService,
    envio as unknown as EnvioService,
    roteiro as unknown as RoteiroService,
    assistente as unknown as AssistenteFilaService,
    recursos as unknown as RecursosService,
  );

  beforeEach(() => {
    jest.resetAllMocks();
    roteiro.doBot.mockResolvedValue(ROTEIRO_PADRAO);
    identificacao.processarMensagem.mockResolvedValue(identificacaoCom());
    triagem.processar.mockResolvedValue({
      acao: 'PERGUNTOU_SERVICO',
      etapa: EtapaBot.AGUARDANDO_TRATAMENTO,
    });
    triagem.avisarSeFechado.mockResolvedValue(false);
    recursos.ladoALado.mockResolvedValue(false);
  });

  describe('paciente que volta (Lote 2)', () => {
    const voltou = () =>
      identificacao.processarMensagem.mockResolvedValue({
        ...identificacaoCom({ statusConversa: StatusConversa.AGUARDANDO }),
        novaConversa: false,
        novoCliente: false,
      });

    it('sugere a quem atendeu e avisa o paciente pelo primeiro nome', async () => {
      voltou();
      fila.sugerirNoRetorno.mockResolvedValue({ id: 'ana', nome: 'Ana Paula' });

      await service.processarMensagem(CLINICA, evento);

      expect(fila.sugerirNoRetorno).toHaveBeenCalledWith(
        CLINICA,
        'conversa-1',
        'mensagem-1',
      );
      expect(envio.enviarTexto).toHaveBeenCalledWith(
        CLINICA,
        'conversa-1',
        expect.stringContaining('já foi para Ana, que te atendeu'),
      );
      expect(triagem.processar).not.toHaveBeenCalled();
    });

    it('usa o texto que a clinica editou (Lote 3)', async () => {
      voltou();
      fila.sugerirNoRetorno.mockResolvedValue({ id: 'ana', nome: 'Ana Paula' });
      roteiro.doBot.mockResolvedValue({
        ...ROTEIRO_PADRAO,
        textos: {
          ...ROTEIRO_PADRAO.textos,
          retornoAoAtendente: 'Que bom te ver! A {atendente} já vem.',
        },
      });

      await service.processarMensagem(CLINICA, evento);

      expect(roteiro.doBot).toHaveBeenCalledWith(CLINICA);
      expect(envio.enviarTexto).toHaveBeenCalledWith(
        CLINICA,
        'conversa-1',
        'Que bom te ver! A Ana já vem.',
      );
    });

    it('sem retorno valido, nada e enviado', async () => {
      voltou();
      fila.sugerirNoRetorno.mockResolvedValue(undefined);

      await service.processarMensagem(CLINICA, evento);

      expect(envio.enviarTexto).not.toHaveBeenCalled();
    });

    it('falha no retorno nao derruba a entrada da mensagem', async () => {
      voltou();
      fila.sugerirNoRetorno.mockRejectedValue(new Error('banco fora'));

      await expect(
        service.processarMensagem(CLINICA, evento),
      ).resolves.toBeDefined();
    });

    it('conversa nova nao passa pelo retorno', async () => {
      identificacao.processarMensagem.mockResolvedValue(
        identificacaoCom({ statusConversa: StatusConversa.AGUARDANDO }),
      );

      await service.processarMensagem(CLINICA, evento);

      expect(fila.sugerirNoRetorno).not.toHaveBeenCalled();
      expect(fila.sugerirAtendente).toHaveBeenCalled();
    });
  });

  it('identifica o lead e roda a triagem quando a conversa esta com o bot', async () => {
    const resultado = await service.processarMensagem(
      CLINICA,
      evento,
      'evento-1',
    );

    expect(identificacao.processarMensagem).toHaveBeenCalledWith(
      CLINICA,
      evento,
      'evento-1',
    );
    expect(triagem.processar).toHaveBeenCalledWith(
      CLINICA,
      'conversa-1',
      evento,
    );
    expect(resultado.triagem?.acao).toBe('PERGUNTOU_SERVICO');
  });

  it('nao deixa o bot responder de novo em reentrega da Meta', async () => {
    identificacao.processarMensagem.mockResolvedValue(
      identificacaoCom({ duplicada: true }),
    );

    const resultado = await service.processarMensagem(CLINICA, evento);

    expect(triagem.processar).not.toHaveBeenCalled();
    expect(resultado.triagem).toBeUndefined();
  });

  it('nao chama o bot em conversa que ja foi para a fila humana', async () => {
    identificacao.processarMensagem.mockResolvedValue(
      identificacaoCom({ statusConversa: StatusConversa.AGUARDANDO }),
    );

    await service.processarMensagem(CLINICA, evento);

    expect(triagem.processar).not.toHaveBeenCalled();
  });

  it('sugere atendente quando o recorrente entra direto na fila (ETP9)', async () => {
    identificacao.processarMensagem.mockResolvedValue(
      identificacaoCom({ statusConversa: StatusConversa.AGUARDANDO }),
    );

    await service.processarMensagem(CLINICA, evento);

    expect(fila.sugerirAtendente).toHaveBeenCalledWith(CLINICA, 'conversa-1');
    // Fora do expediente ele fica sabendo quando a equipe responde (Lote 5).
    expect(triagem.avisarSeFechado).toHaveBeenCalledWith(CLINICA, 'conversa-1');
  });

  it('falha no aviso de fora do horario nao derruba a entrada (Lote 5)', async () => {
    identificacao.processarMensagem.mockResolvedValue(
      identificacaoCom({ statusConversa: StatusConversa.AGUARDANDO }),
    );
    triagem.avisarSeFechado.mockRejectedValue(new Error('Meta fora'));

    await expect(
      service.processarMensagem(CLINICA, evento),
    ).resolves.toBeDefined();
  });

  it('so avisa fora do horario quem chega agora, nao quem ja estava na fila', async () => {
    identificacao.processarMensagem.mockResolvedValue({
      ...identificacaoCom({ statusConversa: StatusConversa.AGUARDANDO }),
      novaConversa: false,
    });
    fila.sugerirNoRetorno.mockResolvedValue(null);

    await service.processarMensagem(CLINICA, evento);

    expect(triagem.avisarSeFechado).not.toHaveBeenCalled();
  });

  it('sugere atendente quando a triagem escala para a fila', async () => {
    triagem.processar.mockResolvedValue({
      acao: 'ESCALOU',
      etapa: EtapaBot.CONCLUIDA,
    });

    await service.processarMensagem(CLINICA, evento);

    expect(fila.sugerirAtendente).toHaveBeenCalledWith(CLINICA, 'conversa-1');
  });

  it('nao sugere atendente enquanto a triagem esta em andamento', async () => {
    await service.processarMensagem(CLINICA, evento);

    expect(fila.sugerirAtendente).not.toHaveBeenCalled();
  });

  it('nao sugere atendente em conversa ja assumida por alguem', async () => {
    identificacao.processarMensagem.mockResolvedValue(
      identificacaoCom({ statusConversa: StatusConversa.EM_ATENDIMENTO }),
    );

    await service.processarMensagem(CLINICA, evento);

    expect(fila.sugerirAtendente).not.toHaveBeenCalled();
  });

  it('nao chama o bot em conversa que um atendente assumiu', async () => {
    identificacao.processarMensagem.mockResolvedValue(
      identificacaoCom({ statusConversa: StatusConversa.EM_ATENDIMENTO }),
    );

    await service.processarMensagem(CLINICA, evento);

    expect(triagem.processar).not.toHaveBeenCalled();
  });

  describe('assistente de IA (Lote 3)', () => {
    it.each([StatusConversa.AGUARDANDO, StatusConversa.EM_ATENDIMENTO])(
      'texto do paciente em conversa %s vai para o assistente',
      async (statusConversa) => {
        identificacao.processarMensagem.mockResolvedValue(
          identificacaoCom({ statusConversa, novaConversa: false }),
        );

        await service.processarMensagem(CLINICA, evento);

        expect(assistente.enfileirarSeLigado).toHaveBeenCalledWith({
          clinicaId: CLINICA,
          conversaId: 'conversa-1',
          mensagemId: 'mensagem-1',
        });
      },
    );

    it('nem durante a triagem, nem em reentrega, nem com midia', async () => {
      await service.processarMensagem(CLINICA, evento);

      identificacao.processarMensagem.mockResolvedValue(
        identificacaoCom({
          statusConversa: StatusConversa.AGUARDANDO,
          duplicada: true,
        }),
      );
      await service.processarMensagem(CLINICA, evento);

      identificacao.processarMensagem.mockResolvedValue(
        identificacaoCom({ statusConversa: StatusConversa.AGUARDANDO }),
      );
      await service.processarMensagem(CLINICA, {
        ...evento,
        tipoMensagem: TipoMensagem.AUDIO,
      });

      expect(assistente.enfileirarSeLigado).not.toHaveBeenCalled();
    });
  });

  describe('midia (Fase 15)', () => {
    const comMidia: EventoMensagemRecebida = {
      ...evento,
      tipoMensagem: TipoMensagem.IMAGEM,
      texto: undefined,
      midia: { id: 'media-1', mime: 'image/jpeg', nome: 'dente.jpg' },
    };

    it('enfileira o download quando a mensagem traz midia', async () => {
      await service.processarMensagem(CLINICA, comMidia, 'evento-1');

      expect(midia.enfileirar).toHaveBeenCalledWith(CLINICA, 'mensagem-1');
    });

    it('mensagem sem midia nao enfileira nada', async () => {
      await service.processarMensagem(CLINICA, evento, 'evento-1');

      expect(midia.enfileirar).not.toHaveBeenCalled();
    });

    it('reentrega da Meta nao baixa a midia de novo', async () => {
      identificacao.processarMensagem.mockResolvedValue(
        identificacaoCom({ duplicada: true }),
      );

      await service.processarMensagem(CLINICA, comMidia, 'evento-1');

      expect(midia.enfileirar).not.toHaveBeenCalled();
    });

    it('falha ao enfileirar nao impede a triagem de rodar', async () => {
      // A foto pode faltar no painel; o paciente nao pode ficar sem resposta.
      midia.enfileirar.mockRejectedValue(new Error('redis fora'));

      const resultado = await service.processarMensagem(
        CLINICA,
        comMidia,
        'evento-1',
      );

      expect(resultado.triagem).toBeDefined();
      expect(triagem.processar).toHaveBeenCalled();
    });
  });
  describe('lado a lado com a plataforma anterior (Lote 10)', () => {
    beforeEach(() => recursos.ladoALado.mockResolvedValue(true));

    it('guarda e nao passa pelo bot', async () => {
      const resultado = await service.processarMensagem(CLINICA, evento);

      expect(recursos.ladoALado).toHaveBeenCalledWith(CLINICA);
      expect(resultado).toEqual({
        identificacao: expect.objectContaining({ conversaId: 'conversa-1' }),
        ladoALado: true,
      });
      expect(triagem.processar).not.toHaveBeenCalled();
    });

    it('na fila, nem aviso, nem sugestao de atendente, nem IA', async () => {
      identificacao.processarMensagem.mockResolvedValue(
        identificacaoCom({ statusConversa: StatusConversa.AGUARDANDO }),
      );
      await service.processarMensagem(CLINICA, evento);

      identificacao.processarMensagem.mockResolvedValue(
        identificacaoCom({
          statusConversa: StatusConversa.AGUARDANDO,
          novaConversa: false,
        }),
      );
      await service.processarMensagem(CLINICA, evento);

      expect(fila.sugerirAtendente).not.toHaveBeenCalled();
      expect(triagem.avisarSeFechado).not.toHaveBeenCalled();
      expect(fila.sugerirNoRetorno).not.toHaveBeenCalled();
      expect(envio.enviarTexto).not.toHaveBeenCalled();
      expect(assistente.enfileirarSeLigado).not.toHaveBeenCalled();
    });

    it('a midia continua sendo baixada, para a equipe ver', async () => {
      await service.processarMensagem(CLINICA, {
        ...evento,
        tipoMensagem: TipoMensagem.IMAGEM,
        midia: { id: 'midia-1', mime: 'image/jpeg' },
      } as EventoMensagemRecebida);

      expect(midia.enfileirar).toHaveBeenCalledWith(CLINICA, 'mensagem-1');
    });
  });
});
