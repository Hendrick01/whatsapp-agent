import { EtapaBot, StatusConversa, TipoMensagem } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  RoteiroDoBot,
  roteiroPadrao,
  textoDoBot,
} from '../roteiro/roteiro';
import { RoteiroService } from '../roteiro/roteiro.service';
import { UnidadePublica, UnidadesService } from '../unidades/unidades.service';
import { EnvioService } from '../whatsapp/envio.service';
import { EventoMensagemRecebida } from '../whatsapp/payload';
import { HORARIO_PADRAO } from './horario';
import { Textos, VERSAO_DO_CONSENTIMENTO } from './triagem.mensagens';
import {
  interpretarIdade,
  MAX_TENTATIVAS,
  normalizarNome,
  TriagemService,
} from './triagem.service';

const CLINICA = 'clinica-1';
const CONVERSA = 'conversa-1';
const CLIENTE = 'cliente-1';

/** Segunda-feira, 10:00 em Sao Paulo. */
const NO_HORARIO = new Date('2026-08-17T13:00:00.000Z');
/** Segunda-feira, 02:00 em Sao Paulo. */
const FORA_DO_HORARIO = new Date('2026-08-17T05:00:00.000Z');

function evento(
  parcial: Partial<EventoMensagemRecebida> = {},
): EventoMensagemRecebida {
  return {
    tipo: 'MENSAGEM_RECEBIDA',
    chaveDedup: 'msg:wamid.X',
    waMessageId: 'wamid.X',
    telefone: '5511987654321',
    tipoMensagem: TipoMensagem.TEXTO,
    texto: 'Oi',
    enviadaEm: NO_HORARIO,
    payload: {},
    ...parcial,
  };
}

// Os casos abaixo sao de clinica odontologica, o modelo de quem ja usava o
// produto antes do Lote 7; o geral tem teste proprio.
const ROTEIRO_PADRAO = roteiroPadrao('ODONTOLOGIA');

describe('TriagemService', () => {
  const conversa = { findUnique: jest.fn(), update: jest.fn() };
  const cliente = { update: jest.fn() };
  const clinica = { findUniqueOrThrow: jest.fn() };
  const escopado = { conversa, cliente };
  const prisma = { paraClinica: jest.fn(() => escopado), clinica };
  const envio = {
    enviarTexto: jest.fn(),
    enviarLista: jest.fn(),
    enviarBotoes: jest.fn(),
  };
  const roteiro = { doBot: jest.fn() };
  const unidades = { ativas: jest.fn() };

  let service: TriagemService;

  /** Estado da conversa que o servico vai ler. */
  function conversaNoBot(
    etapaBot: EtapaBot,
    dadosCliente: Partial<{
      nome: string | null;
      idade: number | null;
      tratamento: string | null;
      consentimentoEm: Date | null;
    }> = {},
    tentativasBot = 0,
    unidadeId: string | null = null,
  ): void {
    conversa.findUnique.mockResolvedValue({
      id: CONVERSA,
      status: StatusConversa.BOT,
      etapaBot,
      tentativasBot,
      unidadeId,
      cliente: {
        id: CLIENTE,
        nome: 'Maria',
        idade: 34,
        tratamento: null,
        // A maioria dos casos deste arquivo testa a coleta de dados, que so
        // acontece depois do aceite (ETP15); o consentimento tem bloco proprio.
        consentimentoEm: new Date('2026-08-01T12:00:00.000Z'),
        ...dadosCliente,
      },
    });
  }

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.paraClinica.mockReturnValue(escopado);
    conversa.update.mockResolvedValue({});
    cliente.update.mockResolvedValue({});
    envio.enviarTexto.mockResolvedValue({ waMessageId: 'x', simulado: true });
    envio.enviarLista.mockResolvedValue({ waMessageId: 'y', simulado: true });
    envio.enviarBotoes.mockResolvedValue({ waMessageId: 'z', simulado: true });
    clinica.findUniqueOrThrow.mockResolvedValue({
      nome: 'Clinica Modelo',
      fusoHorario: 'America/Sao_Paulo',
      horarioAtendimento: HORARIO_PADRAO,
    });

    roteiro.doBot.mockResolvedValue(ROTEIRO_PADRAO);
    // Clinica de uma unidade so, como quase todas: o bot nao pergunta.
    unidades.ativas.mockResolvedValue([]);

    service = new TriagemService(
      prisma as unknown as PrismaService,
      envio as unknown as EnvioService,
      roteiro as unknown as RoteiroService,
      unidades as unknown as UnidadesService,
    );
  });

  describe('unidade da conversa (Lote 5)', () => {
    const unidade = (
      id: string,
      nome: string,
      codigo: string,
      ponto: [number, number] | null,
      endereco: string | null = null,
    ): UnidadePublica => ({
      id,
      nome,
      codigo,
      endereco,
      latitude: ponto?.[0] ?? null,
      longitude: ponto?.[1] ?? null,
      ativa: true,
      ordem: 0,
    });
    const CENTRO = unidade('u-centro', 'Centro', 'centro', [-23.5505, -46.6333]);
    const SANTO_AMARO = unidade(
      'u-sa',
      'Santo Amaro',
      'santo-amaro',
      [-23.6543, -46.7101],
      'Av. Santo Amaro, 100',
    );
    const escolheImplante = () =>
      evento({
        tipoMensagem: TipoMensagem.INTERATIVO,
        respostaId: 'trat_implante',
        texto: 'Implante',
      });
    const gravouUnidade = (id: string) =>
      expect(conversa.update).toHaveBeenCalledWith({
        where: { id: CONVERSA },
        data: { unidadeId: id },
      });

    beforeEach(() => unidades.ativas.mockResolvedValue([CENTRO, SANTO_AMARO]));

    it('depois do servico pergunta a unidade pela lista', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_TRATAMENTO);

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        escolheImplante(),
        NO_HORARIO,
      );

      expect(resultado).toEqual({
        acao: 'PERGUNTOU_UNIDADE',
        etapa: EtapaBot.AGUARDANDO_UNIDADE,
      });
      expect(envio.enviarLista).toHaveBeenCalledWith(
        CLINICA,
        CONVERSA,
        textoDoBot(ROTEIRO_PADRAO, 'perguntaUnidade', { nome: 'Maria' }),
        'Ver unidades',
        [
          { id: 'unid_u-centro', titulo: 'Centro' },
          {
            id: 'unid_u-sa',
            titulo: 'Santo Amaro',
            descricao: 'Av. Santo Amaro, 100',
          },
        ],
      );
      expect(envio.enviarTexto).not.toHaveBeenCalled();
      expect(conversa.update).toHaveBeenCalledWith({
        where: { id: CONVERSA },
        data: { etapaBot: EtapaBot.AGUARDANDO_UNIDADE, tentativasBot: 0 },
      });
    });

    it('conversa que ja chegou com unidade nao pergunta', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_TRATAMENTO, {}, 0, 'u-centro');

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        escolheImplante(),
        NO_HORARIO,
      );

      expect(resultado.acao).toBe('ESCALOU');
      expect(unidades.ativas).not.toHaveBeenCalled();
      expect(envio.enviarLista).not.toHaveBeenCalled();
    });

    it('com uma unidade ativa so, ela fica na conversa sem perguntar', async () => {
      unidades.ativas.mockResolvedValue([CENTRO]);
      conversaNoBot(EtapaBot.AGUARDANDO_TRATAMENTO);

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        escolheImplante(),
        NO_HORARIO,
      );

      expect(resultado.acao).toBe('ESCALOU');
      gravouUnidade('u-centro');
    });

    it('toque na lista grava a unidade e passa para a equipe', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_UNIDADE);

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento({
          tipoMensagem: TipoMensagem.INTERATIVO,
          respostaId: 'unid_u-sa',
          texto: 'Santo Amaro',
        }),
        NO_HORARIO,
      );

      expect(resultado).toEqual({
        acao: 'ESCALOU',
        etapa: EtapaBot.CONCLUIDA,
        semTriagem: false,
      });
      gravouUnidade('u-sa');
      expect(envio.enviarTexto).toHaveBeenCalledWith(
        CLINICA,
        CONVERSA,
        textoDoBot(ROTEIRO_PADRAO, 'handoff', { nome: 'Maria' }),
      );
    });

    it('a localizacao escolhe a mais perto e diz qual, no balao da passagem', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_UNIDADE);

      await service.processar(
        CLINICA,
        CONVERSA,
        evento({
          tipoMensagem: TipoMensagem.LOCALIZACAO,
          texto: undefined,
          // Perto do Largo Treze, em Santo Amaro.
          localizacao: { latitude: -23.6466, longitude: -46.7005 },
        }),
        NO_HORARIO,
      );

      gravouUnidade('u-sa');
      expect(envio.enviarTexto).toHaveBeenCalledTimes(1);
      const texto = envio.enviarTexto.mock.calls[0][2] as string;
      expect(texto).toMatch(
        /^A unidade mais perto de você é a Santo Amaro \(Av\. Santo Amaro, 100\), a uns 1,3 km\.\n\n/,
      );
      expect(texto).toContain('transferindo você');
    });

    it('o nome ou o codigo digitado tambem valem', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_UNIDADE);
      await service.processar(
        CLINICA,
        CONVERSA,
        evento({ texto: 'santo amaro' }),
        NO_HORARIO,
      );
      gravouUnidade('u-sa');

      conversa.update.mockClear();
      conversaNoBot(EtapaBot.AGUARDANDO_UNIDADE);
      await service.processar(
        CLINICA,
        CONVERSA,
        evento({ texto: 'Centro!' }),
        NO_HORARIO,
      );
      gravouUnidade('u-centro');
    });

    it('nao entendeu: avisa e manda a lista de novo, contando a tentativa', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_UNIDADE, {}, 1);

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento({ texto: 'tanto faz' }),
        NO_HORARIO,
      );

      expect(resultado.acao).toBe('PERGUNTOU_UNIDADE');
      expect(envio.enviarTexto).toHaveBeenCalledWith(
        CLINICA,
        CONVERSA,
        textoDoBot(ROTEIRO_PADRAO, 'unidadeInvalida'),
      );
      expect(envio.enviarLista).toHaveBeenCalledTimes(1);
      expect(conversa.update).toHaveBeenCalledWith({
        where: { id: CONVERSA },
        data: { etapaBot: EtapaBot.AGUARDANDO_UNIDADE, tentativasBot: 2 },
      });
    });

    it('localizacao sem nenhuma unidade no mapa conta como nao entendida', async () => {
      unidades.ativas.mockResolvedValue([
        unidade('u1', 'Centro', 'centro', null),
        unidade('u2', 'Sul', 'sul', null),
      ]);
      conversaNoBot(EtapaBot.AGUARDANDO_UNIDADE);

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento({
          tipoMensagem: TipoMensagem.LOCALIZACAO,
          localizacao: { latitude: -23.6, longitude: -46.7 },
        }),
        NO_HORARIO,
      );

      expect(resultado.acao).toBe('PERGUNTOU_UNIDADE');
    });

    it('depois de tres tentativas passa para a equipe sem unidade', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_UNIDADE, {}, MAX_TENTATIVAS - 1);

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento({ texto: 'qualquer uma' }),
        NO_HORARIO,
      );

      expect(resultado).toMatchObject({ acao: 'ESCALOU', semTriagem: true });
      expect(conversa.update).not.toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ unidadeId: expect.anything() }),
        }),
      );
    });
  });

  describe('fora do horario: triagem e fila para a abertura (Lote 5)', () => {
    const escolheImplante = () =>
      evento({
        tipoMensagem: TipoMensagem.INTERATIVO,
        respostaId: 'trat_implante',
        texto: 'Implante',
      });

    it('a triagem corre igual de madrugada, sem encerrar a conversa', async () => {
      conversaNoBot(EtapaBot.NAO_INICIADA);

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento(),
        FORA_DO_HORARIO,
      );

      expect(resultado.acao).toBe('PERGUNTOU_SERVICO');
      expect(envio.enviarLista).toHaveBeenCalledTimes(1);
      expect(conversa.update).not.toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: StatusConversa.ENCERRADA }),
        }),
      );
    });

    it('no fim da triagem entra na fila e diz quando a equipe responde', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_TRATAMENTO);

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        escolheImplante(),
        FORA_DO_HORARIO,
      );

      expect(resultado).toEqual({
        acao: 'ESCALOU',
        etapa: EtapaBot.CONCLUIDA,
        semTriagem: false,
        foraDeHorario: true,
      });
      const texto = envio.enviarTexto.mock.calls[0][2] as string;
      expect(texto).toContain('Maria');
      expect(texto).toContain('volta hoje às 08:00');
      expect(texto).not.toContain('transferindo');
      expect(conversa.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: StatusConversa.AGUARDANDO,
            escaladaEm: expect.any(Date),
          }),
        }),
      );
    });

    it('quem desiste da lista de noite tambem fica sabendo do retorno', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_TRATAMENTO, {}, MAX_TENTATIVAS - 1);

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento({ texto: 'nao quero usar a lista' }),
        FORA_DO_HORARIO,
      );

      expect(resultado).toMatchObject({
        acao: 'ESCALOU',
        semTriagem: true,
        foraDeHorario: true,
      });
      expect(envio.enviarTexto.mock.calls[0][2]).toContain('hoje às 08:00');
    });

    it('horario invalido no banco cai no padrao, em vez de deixar a clinica sem horario', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_TRATAMENTO);
      clinica.findUniqueOrThrow.mockResolvedValue({
        nome: 'Clinica Modelo',
        fusoHorario: 'America/Sao_Paulo',
        horarioAtendimento: { '9': 'aberto' },
      });

      await service.processar(
        CLINICA,
        CONVERSA,
        escolheImplante(),
        FORA_DO_HORARIO,
      );

      expect(envio.enviarTexto.mock.calls[0][2]).toContain('hoje às 08:00');
    });

    it('feriado nacional fecha mesmo dentro do horario (Lote 1)', async () => {
      // Sexta-feira, 25/12/2026, 10:00 em Sao Paulo; a clinica nunca mexeu nos
      // feriados (coluna nula), entao vale o padrao: fecha nos nacionais.
      conversaNoBot(EtapaBot.AGUARDANDO_TRATAMENTO);
      const natal = new Date('2026-12-25T13:00:00.000Z');

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        escolheImplante(),
        natal,
      );

      expect(resultado.foraDeHorario).toBe(true);
      // O dia seguinte (sabado) abre as 08:00; pular varios dias fechados e
      // coberto em horario.spec.ts.
      expect(envio.enviarTexto.mock.calls[0][2]).toContain('amanhã às 08:00');
    });

    it('clinica que abre no feriado passa para a equipe como num dia comum', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_TRATAMENTO);
      clinica.findUniqueOrThrow.mockResolvedValue({
        nome: 'Clinica Modelo',
        fusoHorario: 'America/Sao_Paulo',
        horarioAtendimento: HORARIO_PADRAO,
        feriados: { nacionais: false },
      });

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        escolheImplante(),
        new Date('2026-12-25T13:00:00.000Z'),
      );

      expect(resultado.foraDeHorario).toBeUndefined();
      expect(envio.enviarTexto.mock.calls[0][2]).toContain('transferindo');
    });

    it('sem horario calculavel, a mensagem nao promete um retorno inventado', () => {
      // A promessa e omitida no texto; a decisao de quando ela existe esta em
      // proximaAbertura (coberta em horario.spec.ts).
      const semRetorno = textoDoBot(ROTEIRO_PADRAO, 'handoffForaDeHorario', {
        nome: 'Maria',
        empresa: 'Clinica Modelo',
      });

      expect(semRetorno).toContain('está fechado agora: nossa equipe');
      expect(semRetorno).not.toContain('volta');
    });

    describe('paciente da casa, que pula a triagem', () => {
      beforeEach(() => {
        conversa.findUnique.mockResolvedValue({ cliente: { nome: 'Maria' } });
      });

      it('fora do expediente recebe o aviso de quando a equipe responde', async () => {
        await expect(
          service.avisarSeFechado(CLINICA, CONVERSA, FORA_DO_HORARIO),
        ).resolves.toBe(true);

        const texto = envio.enviarTexto.mock.calls[0][2] as string;
        expect(texto).toContain('Pronto, Maria!');
        expect(texto).toContain('hoje às 08:00');
      });

      it('no horario nao recebe nada: a equipe ja esta ali', async () => {
        await expect(
          service.avisarSeFechado(CLINICA, CONVERSA, NO_HORARIO),
        ).resolves.toBe(false);

        expect(envio.enviarTexto).not.toHaveBeenCalled();
      });
    });
  });

  describe('primeira mensagem no horario', () => {
    it('sauda e pergunta o servico num balao so quando nome e idade ja sao conhecidos', async () => {
      conversaNoBot(EtapaBot.NAO_INICIADA);

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento(),
        NO_HORARIO,
      );

      // Lote 2, item 13: a saudacao vai no topo da lista, nao num texto antes.
      expect(envio.enviarTexto).not.toHaveBeenCalled();
      expect(envio.enviarLista.mock.calls[0][2]).toBe(
        `${textoDoBot(ROTEIRO_PADRAO, 'saudacao', { empresa: 'Clinica Modelo' })}

${textoDoBot(ROTEIRO_PADRAO, 'perguntaServico', { nome: 'Maria' })}`,
      );
      expect(resultado).toEqual({
        acao: 'PERGUNTOU_SERVICO',
        etapa: EtapaBot.AGUARDANDO_TRATAMENTO,
      });
    });

    it('pergunta o nome quando o perfil do WhatsApp nao trouxe', async () => {
      conversaNoBot(EtapaBot.NAO_INICIADA, { nome: null });

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento(),
        NO_HORARIO,
      );

      expect(resultado.acao).toBe('PERGUNTOU_NOME');
      expect(conversa.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { etapaBot: EtapaBot.AGUARDANDO_NOME, tentativasBot: 0 },
        }),
      );
    });

    it('pergunta a idade quando ela ainda falta (ETP11)', async () => {
      conversaNoBot(EtapaBot.NAO_INICIADA, { idade: null });

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento(),
        NO_HORARIO,
      );

      expect(resultado.acao).toBe('PERGUNTOU_IDADE');
      expect(envio.enviarLista).not.toHaveBeenCalled();
    });

    it('oferece os servicos por lista interativa, sem opcao de urgencia (ETP1)', async () => {
      conversaNoBot(EtapaBot.NAO_INICIADA);

      await service.processar(CLINICA, CONVERSA, evento(), NO_HORARIO);

      const itens = envio.enviarLista.mock.calls[0][4] as { titulo: string }[];
      expect(itens.length).toBeLessThanOrEqual(10);
      expect(
        itens.some((item) => /urg|emerg|dor/i.test(item.titulo)),
      ).toBe(false);
    });
  });

  describe('consentimento LGPD (ETP15)', () => {
    it('pede o aceite antes de qualquer pergunta', async () => {
      conversaNoBot(EtapaBot.NAO_INICIADA, { consentimentoEm: null });

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento(),
        NO_HORARIO,
      );

      expect(resultado.acao).toBe('PEDIU_CONSENTIMENTO');
      // Saudacao e consentimento num balao so (Lote 2, item 13).
      expect(envio.enviarTexto).not.toHaveBeenCalled();
      expect(envio.enviarBotoes).toHaveBeenCalledWith(
        CLINICA,
        CONVERSA,
        `${textoDoBot(ROTEIRO_PADRAO, 'saudacao', { empresa: 'Clinica Modelo' })}

${Textos.consentimento('Clinica Modelo')}`,
        expect.arrayContaining([
          expect.objectContaining({ id: 'lgpd_aceito' }),
          expect.objectContaining({ id: 'lgpd_recusado' }),
        ]),
      );
      // Nada e perguntado antes do aceite.
      expect(envio.enviarLista).not.toHaveBeenCalled();
      expect(cliente.update).not.toHaveBeenCalled();
    });

    it('aceite grava a data e a triagem segue', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_CONSENTIMENTO, {
        consentimentoEm: null,
        nome: null,
      });

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento({ respostaId: 'lgpd_aceito' }),
        NO_HORARIO,
      );

      expect(cliente.update).toHaveBeenCalledWith({
        where: { id: CLIENTE },
        data: {
          consentimentoEm: expect.any(Date),
          // Lote 7: prova qual texto foi aceito, e nao so quando.
          consentimentoVersao: VERSAO_DO_CONSENTIMENTO,
          consentimentoRecusadoEm: null,
        },
      });
      expect(resultado.acao).toBe('PERGUNTOU_NOME');
    });

    it('recusa encerra a conversa e marca o cadastro', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_CONSENTIMENTO, {
        consentimentoEm: null,
      });

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento({ respostaId: 'lgpd_recusado' }),
        NO_HORARIO,
      );

      expect(resultado.acao).toBe('CONSENTIMENTO_RECUSADO');
      expect(cliente.update).toHaveBeenCalledWith({
        where: { id: CLIENTE },
        data: {
          consentimentoRecusadoEm: expect.any(Date),
          consentimentoEm: null,
          consentimentoVersao: null,
        },
      });
      expect(conversa.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: StatusConversa.ENCERRADA }),
        }),
      );
    });

    it('resposta fora dos botoes reapresenta a pergunta', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_CONSENTIMENTO, {
        consentimentoEm: null,
      });

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento({ texto: 'como assim?' }),
        NO_HORARIO,
      );

      expect(resultado.acao).toBe('PEDIU_CONSENTIMENTO');
      expect(cliente.update).not.toHaveBeenCalled();
    });

    it('depois de insistir escala para humano, sem presumir o aceite', async () => {
      conversaNoBot(
        EtapaBot.AGUARDANDO_CONSENTIMENTO,
        { consentimentoEm: null },
        MAX_TENTATIVAS - 1,
      );

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento({ texto: 'nao entendi' }),
        NO_HORARIO,
      );

      expect(resultado.acao).toBe('ESCALOU');
      expect(cliente.update).not.toHaveBeenCalled();
    });

    it('quem ja aceitou nao e perguntado de novo', async () => {
      conversaNoBot(EtapaBot.NAO_INICIADA, { nome: null });

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento(),
        NO_HORARIO,
      );

      expect(resultado.acao).toBe('PERGUNTOU_NOME');
      expect(envio.enviarBotoes).not.toHaveBeenCalled();
    });
  });

  describe('coleta de nome', () => {
    it('guarda o nome e segue para a idade', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_NOME, { nome: null, idade: null });

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento({ texto: '  Joana   Prado ' }),
        NO_HORARIO,
      );

      expect(cliente.update).toHaveBeenCalledWith({
        where: { id: CLIENTE },
        data: { nome: 'Joana Prado' },
      });
      expect(resultado.acao).toBe('PERGUNTOU_IDADE');
    });

    it('insiste quando a resposta nao parece nome', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_NOME, { nome: null });

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento({ texto: '123' }),
        NO_HORARIO,
      );

      expect(cliente.update).not.toHaveBeenCalled();
      expect(resultado.acao).toBe('PERGUNTOU_NOME');
      expect(conversa.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { tentativasBot: { increment: 1 } },
        }),
      );
    });
  });

  describe('coleta de idade', () => {
    it('aceita a idade e vai para a lista de servicos', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_IDADE, { idade: null });

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento({ texto: 'tenho 42 anos' }),
        NO_HORARIO,
      );

      expect(cliente.update).toHaveBeenCalledWith({
        where: { id: CLIENTE },
        data: { idade: 42 },
      });
      expect(resultado.acao).toBe('PERGUNTOU_SERVICO');
    });

    it('insiste quando a idade nao da para interpretar', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_IDADE, { idade: null });

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento({ texto: 'sou de 1990, dia 12' }),
        NO_HORARIO,
      );

      expect(cliente.update).not.toHaveBeenCalled();
      expect(resultado.acao).toBe('PERGUNTOU_IDADE');
    });
  });

  describe('roteiro editado pela clinica (Lote 3)', () => {
    const editado: RoteiroDoBot = {
      ...ROTEIRO_PADRAO,
      textos: {
        ...ROTEIRO_PADRAO.textos,
        saudacao: 'Oi! Aqui é a {clinica}.',
        perguntaServico: '[{nome}, ]o que te traz aqui?',
        handoff: 'Valeu[, {nome}]! Já chamo alguém.',
      },
      servicos: [
        { id: 'trat_harmonizacao', titulo: 'Harmonização facial' },
        { id: 'trat_limpeza', titulo: 'Limpeza' },
      ],
      rotuloLista: 'Escolher',
    };

    beforeEach(() => roteiro.doBot.mockResolvedValue(editado));

    it('usa os textos, a lista e o rotulo da clinica', async () => {
      conversaNoBot(EtapaBot.NAO_INICIADA);

      await service.processar(CLINICA, CONVERSA, evento(), NO_HORARIO);

      expect(roteiro.doBot).toHaveBeenCalledWith(CLINICA);
      expect(envio.enviarLista).toHaveBeenCalledWith(
        CLINICA,
        CONVERSA,
        'Oi! Aqui é a Clinica Modelo.\n\nMaria, o que te traz aqui?',
        'Escolher',
        editado.servicos,
      );
    });

    it('toque e texto digitado valem pelos servicos da clinica', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_TRATAMENTO);

      await service.processar(
        CLINICA,
        CONVERSA,
        evento({ texto: 'harmonização' }),
        NO_HORARIO,
      );

      expect(cliente.update).toHaveBeenCalledWith({
        where: { id: CLIENTE },
        data: { tratamento: 'Harmonização facial' },
      });
      expect(envio.enviarTexto).toHaveBeenCalledWith(
        CLINICA,
        CONVERSA,
        'Valeu, Maria! Já chamo alguém.',
      );
    });

    it('toque numa lista antiga, de servico que saiu, recebe a lista nova', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_TRATAMENTO);

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento({
          tipoMensagem: TipoMensagem.INTERATIVO,
          respostaId: 'trat_implante',
          texto: 'Implante',
        }),
        NO_HORARIO,
      );

      expect(resultado.acao).toBe('PERGUNTOU_SERVICO');
      expect(cliente.update).not.toHaveBeenCalled();
      expect(envio.enviarTexto.mock.calls[0][2]).toContain('"Escolher"');
      expect(envio.enviarLista.mock.calls[0][4]).toEqual(editado.servicos);
    });
  });

  describe('escolha do servico e handoff', () => {
    it('pergunta da idade desligada: depois do nome vai direto ao assunto (Lote 7)', async () => {
      roteiro.doBot.mockResolvedValue(roteiroPadrao('GERAL'));
      conversaNoBot(EtapaBot.NAO_INICIADA, { idade: null });

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento(),
        NO_HORARIO,
      );

      expect(resultado.acao).toBe('PERGUNTOU_SERVICO');
      expect(envio.enviarLista).toHaveBeenCalled();
      expect(conversa.update).not.toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ etapaBot: EtapaBot.AGUARDANDO_IDADE }),
        }),
      );
    });

    it('empresa nova: a lista geral vale do mesmo jeito (Lote 7)', async () => {
      roteiro.doBot.mockResolvedValue(roteiroPadrao('GERAL'));
      conversaNoBot(EtapaBot.AGUARDANDO_TRATAMENTO);

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento({
          tipoMensagem: TipoMensagem.INTERATIVO,
          respostaId: 'assunto_orcamento',
          texto: 'Orçamento ou compra',
        }),
        NO_HORARIO,
      );

      expect(cliente.update).toHaveBeenCalledWith({
        where: { id: CLIENTE },
        data: { tratamento: 'Orçamento ou compra' },
      });
      expect(resultado).toEqual(
        expect.objectContaining({ acao: 'ESCALOU', etapa: EtapaBot.CONCLUIDA }),
      );
    });

    it('grava o tratamento e escala para a fila humana', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_TRATAMENTO);

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento({
          tipoMensagem: TipoMensagem.INTERATIVO,
          respostaId: 'trat_implante',
          texto: 'Implante',
        }),
        NO_HORARIO,
      );

      expect(cliente.update).toHaveBeenCalledWith({
        where: { id: CLIENTE },
        data: { tratamento: 'Implante' },
      });
      expect(resultado).toEqual({
        acao: 'ESCALOU',
        etapa: EtapaBot.CONCLUIDA,
        semTriagem: false,
      });
      expect(conversa.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: StatusConversa.AGUARDANDO,
            etapaBot: EtapaBot.CONCLUIDA,
            tentativasBot: 0,
          }),
        }),
      );
    });

    it('nome do servico digitado vale como escolha (Lote 2)', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_TRATAMENTO);

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento({ texto: 'CÁRIE' }),
        NO_HORARIO,
      );

      expect(cliente.update).toHaveBeenCalledWith({
        where: { id: CLIENTE },
        data: { tratamento: 'Restauração / cárie' },
      });
      expect(resultado.acao).toBe('ESCALOU');
    });

    it('frase livre continua recusada e a lista volta', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_TRATAMENTO);

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento({ texto: 'quero implante' }),
        NO_HORARIO,
      );

      expect(cliente.update).not.toHaveBeenCalled();
      expect(resultado.acao).toBe('PERGUNTOU_SERVICO');
      expect(envio.enviarLista).toHaveBeenCalled();
      expect(envio.enviarTexto.mock.calls[0][2]).toContain('escreva só o nome');
    });

    it('ignora id de servico inexistente', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_TRATAMENTO);

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento({ respostaId: 'trat_inventado' }),
        NO_HORARIO,
      );

      expect(resultado.acao).toBe('PERGUNTOU_SERVICO');
    });

    it('depois de MAX_TENTATIVAS desiste e chama um humano', async () => {
      conversaNoBot(EtapaBot.AGUARDANDO_TRATAMENTO, {}, MAX_TENTATIVAS - 1);

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento({ texto: 'nao quero usar a lista' }),
        NO_HORARIO,
      );

      expect(resultado).toMatchObject({ acao: 'ESCALOU', semTriagem: true });
      expect(envio.enviarTexto.mock.calls[0][2]).toContain('atendente');
    });
  });

  describe('limites de responsabilidade', () => {
    it('nao age em conversa que um atendente ja assumiu', async () => {
      conversa.findUnique.mockResolvedValue({
        id: CONVERSA,
        status: StatusConversa.EM_ATENDIMENTO,
        etapaBot: EtapaBot.CONCLUIDA,
        tentativasBot: 0,
        cliente: {
          id: CLIENTE,
          nome: 'Maria',
          idade: 34,
          tratamento: 'X',
          consentimentoEm: new Date('2026-08-01T12:00:00.000Z'),
        },
      });

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento(),
        NO_HORARIO,
      );

      expect(resultado.acao).toBe('IGNORADO');
      expect(envio.enviarTexto).not.toHaveBeenCalled();
      expect(clinica.findUniqueOrThrow).not.toHaveBeenCalled();
    });

    it('nao age em conversa inexistente', async () => {
      conversa.findUnique.mockResolvedValue(null);

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento(),
        NO_HORARIO,
      );

      expect(resultado.acao).toBe('IGNORADO');
    });

    it('estado inesperado escala em vez de reiniciar a conversa', async () => {
      conversaNoBot(EtapaBot.CONCLUIDA);

      const resultado = await service.processar(
        CLINICA,
        CONVERSA,
        evento(),
        NO_HORARIO,
      );

      expect(resultado).toMatchObject({ acao: 'ESCALOU', semTriagem: true });
    });

    it('usa o cliente Prisma escopado na clinica', async () => {
      conversaNoBot(EtapaBot.NAO_INICIADA);

      await service.processar(CLINICA, CONVERSA, evento(), NO_HORARIO);

      expect(prisma.paraClinica).toHaveBeenCalledWith(CLINICA);
    });
  });
});

describe('normalizarNome', () => {
  it('aceita nome comum e colapsa espacos', () => {
    expect(normalizarNome('  Ana   Maria ')).toBe('Ana Maria');
  });

  it('recusa vazio, muito curto, so numeros e texto quilometrico', () => {
    expect(normalizarNome(undefined)).toBeUndefined();
    expect(normalizarNome('   ')).toBeUndefined();
    expect(normalizarNome('A')).toBeUndefined();
    expect(normalizarNome('42')).toBeUndefined();
    expect(normalizarNome('x'.repeat(81))).toBeUndefined();
  });
});

describe('interpretarIdade', () => {
  it('aceita numero puro e numero com palavra', () => {
    expect(interpretarIdade('34')).toBe(34);
    expect(interpretarIdade('tenho 7 anos')).toBe(7);
    expect(interpretarIdade(' 120 ')).toBe(120);
  });

  it('recusa ausencia, fora de faixa e ambiguidade', () => {
    expect(interpretarIdade(undefined)).toBeUndefined();
    expect(interpretarIdade('nao quero dizer')).toBeUndefined();
    expect(interpretarIdade('0')).toBeUndefined();
    expect(interpretarIdade('130')).toBeUndefined();
    // Dois numeros: nao da para saber qual e a idade.
    expect(interpretarIdade('12/05/1990')).toBeUndefined();
  });
});
