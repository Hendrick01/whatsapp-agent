import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  Prisma,
  RemetenteMensagem,
  StatusEntrega,
  TipoMensagem,
} from '@prisma/client';
import { CONSENTIMENTOS } from '../atendimento/triagem.mensagens';
import { MidiaService } from '../midia/midia.service';
import { PrismaService } from '../prisma/prisma.service';
import { TitularService, tituloDoAnuncio } from './titular.service';

const CLINICA = 'clinica-1';
const AGORA = new Date('2026-12-10T12:00:00Z');

describe('TitularService (Lote 11)', () => {
  const cliente = { findUnique: jest.fn() };
  const conversa = { findMany: jest.fn() };
  const agendamento = { findMany: jest.fn() };
  const mensagemImportada = { findMany: jest.fn() };
  const escopado = { cliente, conversa, agendamento, mensagemImportada };
  const prisma = {
    paraClinica: jest.fn(() => escopado),
    clinica: { findUniqueOrThrow: jest.fn() },
  };
  const midia = {
    caminhoNoDisco: jest.fn((relativo: string | null) =>
      relativo ? `/midia/${relativo}` : null,
    ),
    nomeDoArquivo: jest.fn(
      (m: { arquivoNome: string | null; id: string }) =>
        m.arquivoNome ?? `arquivo-${m.id}.jpg`,
    ),
  };

  const servico = new TitularService(
    prisma as unknown as PrismaService,
    midia as unknown as MidiaService,
  );

  const cadastro = {
    id: 'cliente-1',
    nome: 'Maria das Dores',
    telefone: '5511987654321',
    email: 'maria@exemplo.com',
    idade: 41,
    cidade: 'São Paulo',
    tratamento: 'Clareamento',
    observacoes: 'Prefere de manhã',
    statusFunil: 'ORCAMENTO',
    motivoPerda: null,
    retomarEm: new Date('2026-12-20T00:00:00Z'),
    origem: 'Instagram',
    campanha: { nome: 'Verão' },
    tags: [{ tag: { nome: 'VIP' } }, { tag: { nome: 'Indicação' } }],
    importacao: null,
    contatoAnteriorEm: null,
    consentimentoEm: new Date('2026-11-01T13:00:00Z'),
    consentimentoVersao: 2,
    consentimentoRecusadoEm: null,
    anonimizadoEm: null,
    criadoEm: new Date('2026-11-01T12:59:00Z'),
    atualizadoEm: new Date('2026-12-01T10:00:00Z'),
  };

  const mensagem = (dados: Record<string, unknown>) => ({
    id: 'm',
    remetente: RemetenteMensagem.CLIENTE,
    tipo: TipoMensagem.TEXTO,
    texto: null,
    transcricao: null,
    arquivoUrl: null,
    arquivoNome: null,
    arquivoMime: null,
    statusEntrega: StatusEntrega.PENDENTE,
    enviadaEm: new Date('2026-11-01T13:00:00Z'),
    ...dados,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.paraClinica.mockReturnValue(escopado);
    prisma.clinica.findUniqueOrThrow.mockResolvedValue({
      nome: 'Sorriso Centro',
      fusoHorario: 'America/Sao_Paulo',
    });
    cliente.findUnique.mockResolvedValue(cadastro);
    conversa.findMany.mockResolvedValue([]);
    agendamento.findMany.mockResolvedValue([]);
    mensagemImportada.findMany.mockResolvedValue([]);
  });

  it('cliente de outra empresa ou inexistente e 404', async () => {
    cliente.findUnique.mockResolvedValue(null);

    await expect(servico.exportacao(CLINICA, 'x', AGORA)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.paraClinica).toHaveBeenCalledWith(CLINICA);
  });

  it('cadastro anonimizado nao tem mais o que exportar (art. 18, par. 7)', async () => {
    cliente.findUnique.mockResolvedValue({
      ...cadastro,
      anonimizadoEm: new Date('2026-10-05T03:00:00Z'),
    });

    await expect(servico.exportacao(CLINICA, 'cliente-1', AGORA)).rejects.toThrow(
      new ConflictException(
        'Este cadastro foi anonimizado em 2026-10-05: nao ha mais dados pessoais dele para exportar',
      ),
    );
    expect(conversa.findMany).not.toHaveBeenCalled();
  });

  it('o cadastro sai em palavras, com etiquetas e campanha', async () => {
    const { dados } = await servico.exportacao(CLINICA, 'cliente-1', AGORA);

    expect(dados.geradoEm).toBe(AGORA.toISOString());
    expect(dados.empresa).toEqual({
      nome: 'Sorriso Centro',
      fusoHorario: 'America/Sao_Paulo',
    });
    expect(dados.cadastro).toEqual({
      nome: 'Maria das Dores',
      telefone: '5511987654321',
      email: 'maria@exemplo.com',
      idade: 41,
      cidade: 'São Paulo',
      assunto: 'Clareamento',
      observacoes: 'Prefere de manhã',
      etapa: 'Orçamento',
      motivoDaPerda: null,
      retomarEm: '2026-12-20',
      origem: 'Instagram',
      campanha: 'Verão',
      etiquetas: ['Indicação', 'VIP'],
      cadastradoEm: '2026-11-01T12:59:00.000Z',
      alteradoEm: '2026-12-01T10:00:00.000Z',
    });
    expect(dados.importacao).toBeNull();
  });

  it('o aceite traz o texto exato da versao que a pessoa aceitou', async () => {
    cliente.findUnique.mockResolvedValue({ ...cadastro, consentimentoVersao: 1 });

    const { dados } = await servico.exportacao(CLINICA, 'cliente-1', AGORA);

    expect(dados.consentimento).toEqual({
      aceitoEm: '2026-11-01T13:00:00.000Z',
      versao: 1,
      texto: CONSENTIMENTOS[1]('Sorriso Centro'),
      recusadoEm: null,
    });
  });

  it('quem recusou nao tem texto aceito, so a data da recusa', async () => {
    cliente.findUnique.mockResolvedValue({
      ...cadastro,
      consentimentoEm: null,
      consentimentoVersao: null,
      consentimentoRecusadoEm: new Date('2026-11-02T09:00:00Z'),
    });

    const { dados } = await servico.exportacao(CLINICA, 'cliente-1', AGORA);

    expect(dados.consentimento).toEqual({
      aceitoEm: null,
      versao: null,
      texto: null,
      recusadoEm: '2026-11-02T09:00:00.000Z',
    });
  });

  it('as mensagens dizem o lado, sem o nome de quem e da equipe', async () => {
    conversa.findMany.mockResolvedValue([
      {
        criadoEm: new Date('2026-11-01T12:59:00Z'),
        encerradaEm: null,
        unidade: { nome: 'Centro' },
        campanha: null,
        referral: { headline: 'Clareamento com desconto', source_url: 'https://x' },
        mensagens: [
          mensagem({ texto: 'Oi' }),
          mensagem({
            remetente: RemetenteMensagem.BOT,
            texto: 'Olá!',
            statusEntrega: StatusEntrega.LIDA,
          }),
          mensagem({
            remetente: RemetenteMensagem.ATENDENTE,
            texto: 'Tem sim',
            statusEntrega: StatusEntrega.FALHOU,
          }),
          mensagem({
            remetente: RemetenteMensagem.SISTEMA,
            tipo: TipoMensagem.TEMPLATE,
            texto: 'Lembrete',
            statusEntrega: StatusEntrega.ENTREGUE,
          }),
          mensagem({
            tipo: TipoMensagem.AUDIO,
            transcricao: 'pode ser amanhã',
          }),
        ],
      },
    ]);

    const { dados } = await servico.exportacao(CLINICA, 'cliente-1', AGORA);

    // Os registros internos do fluxo ("assumida por Fulano") nem sao lidos.
    expect(conversa.findMany.mock.calls[0][0].include.mensagens.where).toEqual({
      statusEntrega: { not: StatusEntrega.INTERNA },
    });
    const [primeira] = dados.conversas;
    expect(primeira.unidade).toBe('Centro');
    expect(primeira.anuncio).toBe('Clareamento com desconto');
    expect(primeira.mensagens.map((m) => [m.de, m.texto, m.entrega])).toEqual([
      ['cliente', 'Oi', null],
      ['bot', 'Olá!', 'lida'],
      ['equipe', 'Tem sim', 'nao entregue'],
      ['automacao', 'Lembrete', 'entregue'],
      ['cliente', null, null],
    ]);
    expect(primeira.mensagens[4].transcricao).toBe('pode ser amanhã');
    expect(JSON.stringify(dados)).not.toContain('usuarioId');
  });

  it('arquivos vao para o .zip com nome unico, e os que sumiram do disco ficam de fora', async () => {
    midia.caminhoNoDisco.mockImplementation((relativo: string | null) =>
      relativo === 'sumiu.jpg' ? null : relativo ? `/midia/${relativo}` : null,
    );
    conversa.findMany.mockResolvedValue([
      {
        criadoEm: new Date('2026-11-01T12:59:00Z'),
        encerradaEm: null,
        unidade: null,
        campanha: null,
        referral: null,
        mensagens: [
          mensagem({ id: 'a', tipo: TipoMensagem.IMAGEM, arquivoUrl: 'c/1.jpg', arquivoNome: 'foto.jpg' }),
          mensagem({ id: 'b', tipo: TipoMensagem.IMAGEM, arquivoUrl: 'c/2.jpg', arquivoNome: 'foto.jpg' }),
          mensagem({ id: 'c', tipo: TipoMensagem.IMAGEM, arquivoUrl: 'sumiu.jpg', arquivoNome: 'velha.jpg' }),
        ],
      },
    ]);

    const { dados, arquivos } = await servico.exportacao(CLINICA, 'cliente-1', AGORA);

    expect(dados.conversas[0].mensagens.map((m) => m.arquivo)).toEqual([
      'arquivos/2026-11-01-foto.jpg',
      'arquivos/2026-11-01-2-foto.jpg',
      null,
    ]);
    expect(arquivos).toEqual([
      { noZip: 'arquivos/2026-11-01-foto.jpg', caminho: '/midia/c/1.jpg' },
      { noZip: 'arquivos/2026-11-01-2-foto.jpg', caminho: '/midia/c/2.jpg' },
    ]);
    expect(JSON.stringify(dados)).not.toContain('/midia/');
  });

  it('agendamentos com o profissional, a situacao e o valor', async () => {
    agendamento.findMany.mockResolvedValue([
      {
        inicioEm: new Date('2026-12-15T17:00:00Z'),
        duracaoMinutos: 45,
        status: 'CONFIRMADO',
        dentista: { nome: 'Dra. Ana' },
        procedimento: 'Clareamento',
        observacao: null,
        valor: new Prisma.Decimal('350'),
        lembreteEnviadoEm: null,
      },
    ]);

    const { dados } = await servico.exportacao(CLINICA, 'cliente-1', AGORA);

    expect(dados.agendamentos).toEqual([
      {
        inicioEm: '2026-12-15T17:00:00.000Z',
        duracaoMinutos: 45,
        situacao: 'Confirmado',
        profissional: 'Dra. Ana',
        procedimento: 'Clareamento',
        observacao: null,
        valor: '350.00',
        lembreteEnviadoEm: null,
      },
    ]);
  });

  it('o historico de outra plataforma entra sem o nome do funcionario de la', async () => {
    cliente.findUnique.mockResolvedValue({
      ...cadastro,
      importacao: { origem: 'Kommo', concluidaEm: new Date('2026-12-01T15:00:00Z') },
      contatoAnteriorEm: new Date('2026-11-28T10:00:00Z'),
    });
    mensagemImportada.findMany.mockResolvedValue([
      { enviadaEm: new Date('2026-11-28T09:58:00Z'), doCliente: true, autor: null, texto: 'Oi' },
      { enviadaEm: new Date('2026-11-28T10:00:00Z'), doCliente: false, autor: 'Carla', texto: 'Olá' },
    ]);

    const { dados } = await servico.exportacao(CLINICA, 'cliente-1', AGORA);

    expect(dados.importacao).toEqual({
      plataforma: 'Kommo',
      importadoEm: '2026-12-01T15:00:00.000Z',
      ultimoContatoLa: '2026-11-28T10:00:00.000Z',
    });
    expect(dados.historicoAnterior).toEqual([
      { enviadaEm: '2026-11-28T09:58:00.000Z', de: 'cliente', texto: 'Oi' },
      { enviadaEm: '2026-11-28T10:00:00.000Z', de: 'empresa', texto: 'Olá' },
    ]);
    expect(JSON.stringify(dados)).not.toContain('Carla');
  });

  it('o titulo do anuncio vem do headline ou, sem ele, do link', () => {
    expect(tituloDoAnuncio({ headline: ' Promo ', source_url: 'https://a' })).toBe('Promo');
    expect(tituloDoAnuncio({ source_url: 'https://a' })).toBe('https://a');
    expect(tituloDoAnuncio({ headline: '' })).toBeNull();
    expect(tituloDoAnuncio(null)).toBeNull();
  });
});
