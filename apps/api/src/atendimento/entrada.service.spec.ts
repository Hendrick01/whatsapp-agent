import { EtapaBot, StatusConversa, TipoMensagem } from '@prisma/client';
import { EventoMensagemRecebida } from '../whatsapp/payload';
import { FilaService } from '../fila/fila.service';
import { EntradaService } from './entrada.service';
import { IdentificacaoService } from './identificacao.service';
import { TriagemService } from './triagem.service';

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
  const triagem = { processar: jest.fn() };
  const fila = { sugerirAtendente: jest.fn() };

  const service = new EntradaService(
    identificacao as unknown as IdentificacaoService,
    triagem as unknown as TriagemService,
    fila as unknown as FilaService,
  );

  beforeEach(() => {
    jest.resetAllMocks();
    identificacao.processarMensagem.mockResolvedValue(identificacaoCom());
    triagem.processar.mockResolvedValue({
      acao: 'PERGUNTOU_SERVICO',
      etapa: EtapaBot.AGUARDANDO_TRATAMENTO,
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
});
