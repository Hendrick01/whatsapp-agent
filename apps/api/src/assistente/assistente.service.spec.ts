import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  PapelUsuario,
  Prisma,
  RemetenteMensagem,
  StatusConversa,
  StatusEntrega,
} from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { ROTEIRO_PADRAO } from '../roteiro/roteiro';
import { RoteiroService } from '../roteiro/roteiro.service';
import { EnvioService } from '../whatsapp/envio.service';
import { NOMES_DAS_CONFIRMACOES } from './assistente';
import { AssistenteService } from './assistente.service';
import { ConhecimentosService } from './conhecimentos.service';
import { EnsinamentosService } from './ensinamentos.service';
import { ErroDoModelo, ModeloClient } from './modelo.client';

const CLINICA = 'clinica-1';
const CONVERSA = 'conversa-1';
const MENSAGEM = 'mensagem-9';

const admin: UsuarioAutenticado = {
  id: 'admin-1',
  clinicaId: CLINICA,
  papel: PapelUsuario.ADMIN,
  email: 'admin@clinica.local',
};
const supervisor: UsuarioAutenticado = {
  ...admin,
  id: 'sup-1',
  papel: PapelUsuario.SUPERVISOR,
};

const CONFIRMADA = {
  usuarioId: 'admin-1',
  em: '2026-12-09T10:00:00.000Z',
};

const FATOS = {
  endereco: 'Rua das Flores, 100.',
  horario: '',
  convenios: '',
  pagamento: '',
};

const respostaDoModelo = (parcial: Record<string, unknown> = {}) =>
  JSON.stringify({
    resposta: 'Ficamos na Rua das Flores, 100.',
    conhecimento: 1,
    variosAssuntos: false,
    saude: false,
    ...parcial,
  });

/** Fato antigo, depois da migração do Lote 6: liberado para sair sozinho. */
const ENDERECO_NA_BASE = {
  id: 'k-endereco',
  tipo: 'OUTRO' as const,
  titulo: 'Endereço e como chegar',
  conteudo: 'Rua das Flores, 100.',
  palavrasChave: ['endereco', 'localizacao'],
  respondeSozinha: true,
  atualizadoEm: new Date('2026-12-01T00:00:00.000Z'),
};

describe('AssistenteService (Lote 3)', () => {
  const conversa = { findUnique: jest.fn() };
  const mensagem = {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
  };
  const sugestaoDoAssistente = {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  };
  const usuario = { findUnique: jest.fn() };
  const escopado = { conversa, mensagem, sugestaoDoAssistente, usuario };
  const prisma = {
    paraClinica: jest.fn(() => escopado),
    clinica: {
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
    },
  };
  const modelo = {
    configurado: true,
    descricao: 'qwen',
    conversar: jest.fn(),
  };
  const roteiro = { doBot: jest.fn() };
  const envio = { enviarTexto: jest.fn() };
  const realtime = { broadcastParaClinica: jest.fn() };
  const conhecimentos = { ativos: jest.fn() };
  const ensinamentos = { ativos: jest.fn() };

  let service: AssistenteService;

  const comModo = (modo: string, fatos = FATOS) =>
    prisma.clinica.findUnique.mockResolvedValue({
      assistente: { modo, fatos, confirmacao: CONFIRMADA },
    });

  beforeEach(() => {
    jest.resetAllMocks();
    modelo.configurado = true;
    prisma.paraClinica.mockReturnValue(escopado);
    prisma.clinica.findUniqueOrThrow.mockResolvedValue({
      nome: 'Clínica Sorriso',
    });
    comModo('SOMBRA');
    roteiro.doBot.mockResolvedValue(ROTEIRO_PADRAO);
    conversa.findUnique.mockResolvedValue({
      status: StatusConversa.AGUARDANDO,
      atendenteId: null,
    });
    mensagem.findFirst.mockResolvedValue({
      id: MENSAGEM,
      texto: 'Qual o endereço de vocês?',
    });
    mensagem.findMany.mockResolvedValue([
      {
        remetente: RemetenteMensagem.CLIENTE,
        tipo: 'TEXTO',
        texto: 'Qual o endereço de vocês? Meu cel 11987654321',
        statusEntrega: StatusEntrega.ENTREGUE,
      },
      {
        remetente: RemetenteMensagem.SISTEMA,
        tipo: 'TEXTO',
        texto: 'Paciente prefere manhã (nota interna)',
        statusEntrega: StatusEntrega.INTERNA,
      },
    ]);
    sugestaoDoAssistente.findUnique.mockResolvedValue(null);
    sugestaoDoAssistente.count.mockResolvedValue(0);
    sugestaoDoAssistente.create.mockResolvedValue({ id: 'sugestao-1' });
    modelo.conversar.mockResolvedValue(respostaDoModelo());
    envio.enviarTexto.mockResolvedValue({ waMessageId: 'wamid.X' });

    service = new AssistenteService(
      prisma as unknown as PrismaService,
      modelo as unknown as ModeloClient,
      roteiro as unknown as RoteiroService,
      envio as unknown as EnvioService,
      realtime as unknown as RealtimeGateway,
      conhecimentos as unknown as ConhecimentosService,
      ensinamentos as unknown as EnsinamentosService,
    );
    conhecimentos.ativos.mockResolvedValue([ENDERECO_NA_BASE]);
    ensinamentos.ativos.mockResolvedValue([]);
  });

  describe('sugerir', () => {
    it('sombra: guarda a sugestao e nao envia nada ao paciente', async () => {
      await expect(
        service.sugerir(CLINICA, CONVERSA, MENSAGEM),
      ).resolves.toEqual({
        feita: true,
        sugestaoId: 'sugestao-1',
        enviadaSozinha: false,
      });

      expect(sugestaoDoAssistente.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          clinicaId: CLINICA,
          conversaId: CONVERSA,
          mensagemId: MENSAGEM,
          modo: 'SOMBRA',
          texto: 'Ficamos na Rua das Flores, 100.',
          conhecimentoUsadoId: 'k-endereco',
          motivo: null,
        }),
      });
      expect(envio.enviarTexto).not.toHaveBeenCalled();
      expect(realtime.broadcastParaClinica).toHaveBeenCalledWith(
        CLINICA,
        'assistente:sugestao',
        expect.objectContaining({ conversaId: CONVERSA }),
      );
    });

    it('o modelo nao ve nota interna, nome nem telefone do paciente', async () => {
      await service.sugerir(CLINICA, CONVERSA, MENSAGEM);

      const enviado = JSON.stringify(modelo.conversar.mock.calls[0][0]);
      expect(enviado).not.toMatch(/nota interna|11987654321/);
      expect(enviado).toContain('Meu cel [número]');
      expect(enviado).toContain('Clínica Sorriso');
    });

    it('so o conhecimento que tem a ver com a pergunta vai ao modelo (Lote 6)', async () => {
      const item = (
        titulo: string,
        conteudo: string,
        palavrasChave: string[] = [],
      ) => ({
        id: titulo,
        tipo: 'POLITICA' as const,
        titulo,
        conteudo,
        palavrasChave,
        atualizadoEm: new Date('2026-12-01T00:00:00.000Z'),
      });
      conhecimentos.ativos.mockResolvedValue([
        item('Como chegar', 'Ficamos na Rua das Flores, 100.', [
          'endereco',
          'localizacao',
        ]),
        item('Troca e devolução', 'Troca em até 30 dias com nota.'),
      ]);

      await service.sugerir(CLINICA, CONVERSA, MENSAGEM);

      expect(conhecimentos.ativos).toHaveBeenCalledWith(CLINICA);
      const sistema = modelo.conversar.mock.calls[0][0][0].content as string;
      expect(sistema).toContain(
        '[1] Regra da casa · Como chegar: Ficamos na Rua das Flores, 100.',
      );
      expect(sistema).not.toContain('Troca');
    });

    it('todo ensinamento ativo vai ao modelo, depois das regras fixas (Lote 6)', async () => {
      ensinamentos.ativos.mockResolvedValue([
        'Pergunte o nome do cliente antes de passar preço.',
        'Não ofereça desconto.',
      ]);

      await service.sugerir(CLINICA, CONVERSA, MENSAGEM);

      expect(ensinamentos.ativos).toHaveBeenCalledWith(CLINICA);
      const sistema = modelo.conversar.mock.calls[0][0][0].content as string;
      expect(sistema).toContain(
        '- Pergunte o nome do cliente antes de passar preço.\n- Não ofereça desconto.',
      );
      expect(sistema.indexOf('Não ofereça desconto')).toBeGreaterThan(
        sistema.indexOf('Nunca oriente sobre sintoma'),
      );
    });

    it('sem conhecimento cadastrado, o modelo sabe que nao sabe', async () => {
      conhecimentos.ativos.mockResolvedValue([]);

      await service.sugerir(CLINICA, CONVERSA, MENSAGEM);

      const sistema = modelo.conversar.mock.calls[0][0][0].content as string;
      expect(sistema).toContain('nada cadastrado ainda');
    });

    it('sozinha: conhecimento liberado sai como esta, com nota para a equipe (Lote 6)', async () => {
      comModo('SOZINHA');

      await expect(
        service.sugerir(CLINICA, CONVERSA, MENSAGEM),
      ).resolves.toEqual({
        feita: true,
        sugestaoId: 'sugestao-1',
        enviadaSozinha: true,
      });

      expect(envio.enviarTexto).toHaveBeenCalledWith(
        CLINICA,
        CONVERSA,
        'Rua das Flores, 100.',
        { remetente: RemetenteMensagem.BOT },
      );
      expect(sugestaoDoAssistente.update).toHaveBeenCalledWith({
        where: { id: 'sugestao-1' },
        data: { enviadaSozinha: true },
      });
      expect(mensagem.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          remetente: RemetenteMensagem.SISTEMA,
          statusEntrega: StatusEntrega.INTERNA,
          texto: expect.stringContaining('"Endereço e como chegar"'),
        }),
      });
      expect(sugestaoDoAssistente.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ conhecimentoUsadoId: 'k-endereco' }),
      });
    });

    it('sozinha: conhecimento sem a marca fica como sugestao (Lote 6)', async () => {
      comModo('SOZINHA');
      conhecimentos.ativos.mockResolvedValue([
        { ...ENDERECO_NA_BASE, respondeSozinha: false },
      ]);

      await expect(
        service.sugerir(CLINICA, CONVERSA, MENSAGEM),
      ).resolves.toEqual(expect.objectContaining({ enviadaSozinha: false }));
      expect(envio.enviarTexto).not.toHaveBeenCalled();
      expect(sugestaoDoAssistente.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          motivo: 'Conhecimento não liberado para responder sozinha',
        }),
      });
    });

    it('sozinha: alguem assumiu enquanto o modelo pensava, entao nao envia', async () => {
      comModo('SOZINHA');
      conversa.findUnique
        .mockResolvedValueOnce({
          status: StatusConversa.AGUARDANDO,
          atendenteId: null,
        })
        .mockResolvedValueOnce({
          status: StatusConversa.EM_ATENDIMENTO,
          atendenteId: 'ana',
        });

      const resultado = await service.sugerir(CLINICA, CONVERSA, MENSAGEM);

      expect(resultado).toEqual(
        expect.objectContaining({ enviadaSozinha: false }),
      );
      expect(envio.enviarTexto).not.toHaveBeenCalled();
      expect(sugestaoDoAssistente.update).toHaveBeenCalledWith({
        where: { id: 'sugestao-1' },
        data: { motivo: 'Conversa com atendente' },
      });
    });

    it('sozinha: assunto de saude fica como sugestao, com o motivo', async () => {
      comModo('SOZINHA');
      mensagem.findFirst.mockResolvedValue({
        id: MENSAGEM,
        texto: 'Qual o endereço? Estou com dor',
      });

      await service.sugerir(CLINICA, CONVERSA, MENSAGEM);

      expect(envio.enviarTexto).not.toHaveBeenCalled();
      expect(sugestaoDoAssistente.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ motivo: 'Assunto de saúde' }),
      });
    });

    it('sozinha: falha no envio fica registrada e a sugestao continua', async () => {
      comModo('SOZINHA');
      envio.enviarTexto.mockRejectedValue(new Error('Meta fora do ar'));

      await expect(
        service.sugerir(CLINICA, CONVERSA, MENSAGEM),
      ).resolves.toEqual(expect.objectContaining({ enviadaSozinha: false }));
      expect(sugestaoDoAssistente.update).toHaveBeenCalledWith({
        where: { id: 'sugestao-1' },
        data: { motivo: 'Falha no envio: Meta fora do ar' },
      });
    });

    it.each<[string, () => void, string]>([
      ['desligado', () => comModo('DESLIGADO'), 'Assistente desligado'],
      [
        'sem modelo no servidor',
        () => {
          modelo.configurado = false;
        },
        'Assistente desligado',
      ],
      [
        'conversa voltou ao bot ou encerrou',
        () =>
          conversa.findUnique.mockResolvedValue({
            status: StatusConversa.ENCERRADA,
            atendenteId: null,
          }),
        'Conversa fora do atendimento',
      ],
      [
        'paciente mandou outra mensagem depois',
        () =>
          mensagem.findFirst.mockResolvedValue({
            id: 'mais-nova',
            texto: 'oi',
          }),
        'Chegou mensagem mais nova',
      ],
      [
        'reprocessamento',
        () => sugestaoDoAssistente.findUnique.mockResolvedValue({ id: 's' }),
        'Sugestão já feita',
      ],
    ])('%s: nao chama o modelo', async (_, preparar, motivo) => {
      preparar();

      await expect(
        service.sugerir(CLINICA, CONVERSA, MENSAGEM),
      ).resolves.toEqual({ feita: false, motivo });
      expect(modelo.conversar).not.toHaveBeenCalled();
    });

    it('dois jobs da mesma mensagem: a unique decide', async () => {
      sugestaoDoAssistente.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('unique', {
          code: 'P2002',
          clientVersion: '6',
        }),
      );

      await expect(
        service.sugerir(CLINICA, CONVERSA, MENSAGEM),
      ).resolves.toEqual({ feita: false, motivo: 'Sugestão já feita' });
      expect(realtime.broadcastParaClinica).not.toHaveBeenCalled();
    });

    it('erro do modelo sobe, para a fila tentar de novo', async () => {
      modelo.conversar.mockRejectedValue(new Error('O modelo respondeu 503'));

      await expect(
        service.sugerir(CLINICA, CONVERSA, MENSAGEM),
      ).rejects.toThrow('503');
      expect(sugestaoDoAssistente.create).not.toHaveBeenCalled();
    });
  });

  describe('registrarResposta', () => {
    it('com "Usar esta resposta", marca a sugestao usada', async () => {
      sugestaoDoAssistente.findFirst.mockResolvedValueOnce({
        id: 'sugestao-1',
      });

      await service.registrarResposta(
        CLINICA,
        CONVERSA,
        'Rua A, 100',
        'sugestao-1',
      );

      expect(sugestaoDoAssistente.update).toHaveBeenCalledWith({
        where: { id: 'sugestao-1' },
        data: {
          respostaDoAtendente: 'Rua A, 100',
          respondidaEm: expect.any(Date),
          usada: true,
        },
      });
    });

    it('sem tocar no botao, liga a resposta a ultima sugestao pendente', async () => {
      sugestaoDoAssistente.findFirst.mockResolvedValueOnce({
        id: 'sugestao-2',
      });

      await service.registrarResposta(CLINICA, CONVERSA, 'Olá!');

      expect(sugestaoDoAssistente.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            conversaId: CONVERSA,
            respondidaEm: null,
            enviadaSozinha: false,
          },
        }),
      );
      expect(sugestaoDoAssistente.update).toHaveBeenCalledWith({
        where: { id: 'sugestao-2' },
        data: expect.objectContaining({ usada: false }),
      });
    });

    it('falha aqui nao derruba o envio do atendente', async () => {
      sugestaoDoAssistente.findFirst.mockRejectedValue(new Error('banco'));

      await expect(
        service.registrarResposta(CLINICA, CONVERSA, 'Olá!'),
      ).resolves.toBeUndefined();
    });
  });

  describe('alterar', () => {
    beforeEach(() => {
      prisma.clinica.findUnique.mockResolvedValue({ assistente: null });
    });

    it('administrador liga confirmando os quatro itens, e fica registrado quem', async () => {
      await service.alterar(admin, {
        modo: 'SOMBRA',
        confirmacoes: NOMES_DAS_CONFIRMACOES,
      });

      expect(prisma.clinica.update).toHaveBeenCalledWith({
        where: { id: CLINICA },
        data: {
          assistente: {
            modo: 'SOMBRA',
            perfil: { ramo: '', tom: 'CORDIAL' },
            confirmacao: { usuarioId: 'admin-1', em: expect.any(String) },
          },
        },
      });
    });

    it('sem as confirmacoes, recusa', async () => {
      await expect(
        service.alterar(admin, { modo: 'SOMBRA' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.clinica.update).not.toHaveBeenCalled();
    });

    it('supervisao edita o perfil, mas nao muda o modo', async () => {
      await expect(
        service.alterar(supervisor, {
          modo: 'SOZINHA',
          confirmacoes: NOMES_DAS_CONFIRMACOES,
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      await service.alterar(supervisor, { perfil: { tom: 'FORMAL' } });
      expect(prisma.clinica.update).toHaveBeenCalled();
    });

    it('supervisao diz o que a empresa faz e o tom (Lote 6)', async () => {
      comModo('COPILOTO');

      await service.alterar(supervisor, {
        perfil: { ramo: '  loja de roupas  ', tom: 'DESCONTRAIDO' },
      });

      expect(prisma.clinica.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            assistente: expect.objectContaining({
              modo: 'COPILOTO',
              perfil: { ramo: 'loja de roupas', tom: 'DESCONTRAIDO' },
            }),
          },
        }),
      );
    });
  });

  it('painel mostra quem confirmou e se o servidor tem modelo', async () => {
    comModo('COPILOTO');
    usuario.findUnique.mockResolvedValue({ nome: 'Dra. Ana' });

    const painel = await service.painel(supervisor);

    expect(painel).toEqual(
      expect.objectContaining({
        modo: 'COPILOTO',
        confirmacao: { por: 'Dra. Ana', em: CONFIRMADA.em },
        servidor: { configurado: true, modelo: 'qwen' },
        podeMudarModo: false,
      }),
    );
    expect(painel.confirmacoes).toHaveLength(4);
  });

  it('comparacao diz quais respostas da equipe ja viraram conhecimento (Lote 6)', async () => {
    sugestaoDoAssistente.count.mockResolvedValue(2);
    sugestaoDoAssistente.findMany.mockResolvedValue([
      {
        id: 'sugestao-1',
        mensagemId: MENSAGEM,
        modo: 'SOMBRA',
        texto: 'Vou confirmar com a equipe.',
        assunto: null,
        enviadaSozinha: false,
        motivo: null,
        usada: false,
        respondidaEm: new Date(),
        respostaDoAtendente: 'Aceitamos Pix e cartão.',
        duracaoMs: 900,
        criadoEm: new Date(),
        mensagem: { texto: 'Aceitam cartão?' },
        conhecimento: { id: 'conhecimento-1' },
        conhecimentoUsado: { titulo: 'Formas de pagamento' },
      },
    ]);

    const { itens } = await service.comparacao(supervisor);

    expect(sugestaoDoAssistente.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          conhecimento: { select: { id: true } },
        }),
      }),
    );
    expect(itens[0].conhecimentoId).toBe('conhecimento-1');
    expect(itens[0].conhecimentoUsado).toBe('Formas de pagamento');
  });

  describe('testar no painel (Lote 6)', () => {
    const CARTAO = {
      id: 'k1',
      tipo: 'POLITICA' as const,
      titulo: 'Formas de pagamento',
      conteudo: 'Pix e cartão em até 3x.',
      palavrasChave: ['cartao', 'parcelar'],
      atualizadoEm: new Date('2026-12-01T00:00:00.000Z'),
    };

    it('mesmo desligada: so a pergunta vai ao modelo, e nada sai nem fica gravado', async () => {
      comModo('DESLIGADO');
      conhecimentos.ativos.mockResolvedValue([CARTAO]);
      modelo.conversar.mockResolvedValue(
        respostaDoModelo({
          resposta: 'Aceitamos Pix e cartão em até 3x.',
          conhecimento: 1,
        }),
      );

      const resultado = await service.testar(
        supervisor,
        '  Vocês parcelam no cartão? ',
      );

      const [sistema, ...falas] = modelo.conversar.mock.calls[0][0];
      expect(falas).toEqual([
        { role: 'user', content: 'Vocês parcelam no cartão?' },
      ]);
      expect(sistema.content).toContain(
        'Formas de pagamento: Pix e cartão em até 3x.',
      );
      expect(resultado).toMatchObject({
        resposta: 'Aceitamos Pix e cartão em até 3x.',
        conhecimentos: [
          { id: 'k1', tipo: 'POLITICA', titulo: 'Formas de pagamento' },
        ],
        noFormato: true,
      });
      expect(sugestaoDoAssistente.create).not.toHaveBeenCalled();
      expect(mensagem.create).not.toHaveBeenCalled();
      expect(envio.enviarTexto).not.toHaveBeenCalled();
      expect(realtime.broadcastParaClinica).not.toHaveBeenCalled();
    });

    it('diz o que sairia no modo sozinha, e por que nao sairia', async () => {
      const sairia = await service.testar(
        supervisor,
        'Qual o endereço de vocês?',
      );
      expect(sairia.sozinha).toEqual({
        sairia: true,
        texto: 'Rua das Flores, 100.',
      });

      modelo.conversar.mockResolvedValue(respostaDoModelo({ saude: true }));
      const naoSairia = await service.testar(
        supervisor,
        'Qual o endereço? Estou com muita dor',
      );
      expect(naoSairia.sozinha).toEqual({
        sairia: false,
        motivo: 'Assunto de saúde',
      });
    });

    it('pergunta vazia, servidor sem modelo ou modelo fora do ar: erro claro', async () => {
      await expect(service.testar(supervisor, '   ')).rejects.toBeInstanceOf(
        BadRequestException,
      );

      modelo.conversar.mockRejectedValue(new ErroDoModelo('tempo esgotado'));
      await expect(service.testar(supervisor, 'Oi?')).rejects.toThrow(
        /não respondeu agora/,
      );

      modelo.configurado = false;
      await expect(service.testar(supervisor, 'Oi?')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });
  });
});
