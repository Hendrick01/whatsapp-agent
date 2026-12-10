import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import {
  ConflictException,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import {
  Prisma,
  RemetenteMensagem,
  StatusEntrega,
  TipoMensagem,
} from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { CONSENTIMENTOS } from '../atendimento/triagem.mensagens';
import { MidiaService } from '../midia/midia.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CADASTROS_NA_BUSCA_POR_NOME,
  TitularService,
  tituloDoAnuncio,
} from './titular.service';
import * as zip from './zip';

const CLINICA = 'clinica-1';
const AGORA = new Date('2026-12-10T12:00:00Z');

describe('TitularService (Lote 11)', () => {
  const cliente = { findUnique: jest.fn(), findMany: jest.fn() };
  const conversa = { findMany: jest.fn() };
  const agendamento = { findMany: jest.fn() };
  const mensagemImportada = { findMany: jest.fn() };
  const sugestaoDoAssistente = { count: jest.fn() };
  const escopado = {
    cliente,
    conversa,
    agendamento,
    mensagemImportada,
    sugestaoDoAssistente,
  };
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

  const auditoria = { registrar: jest.fn() };
  const configuracoes: Record<string, unknown> = {};
  const config = { getOrThrow: jest.fn((chave: string) => configuracoes[chave]) };

  const servico = new TitularService(
    prisma as unknown as PrismaService,
    midia as unknown as MidiaService,
    config as unknown as ConfigService,
    auditoria as unknown as AuditoriaService,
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
      razaoSocial: 'Sorriso Centro Odontologia Ltda',
      documento: '12ABC34501DE35',
      encarregadoNome: 'Ana Souza',
      privacidadeContato: 'privacidade@sorriso.com.br',
      assistente: null,
      recursos: null,
    });
    Object.assign(configuracoes, {
      privacidade: {
        operador: 'Plataforma Exemplo',
        documento: '11.222.333/0001-81',
        contato: 'dpo@plataforma.test',
        encarregado: '',
      },
      lgpd: { retencaoLeadMeses: 24, retencaoPacienteMeses: 60, retencaoRecusaDias: 30 },
      ia: { url: '' },
      transcricao: { url: '' },
    });
    sugestaoDoAssistente.count.mockResolvedValue(0);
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

  describe('o que a declaracao precisa dizer (art. 9 e art. 19, II)', () => {
    it('quem controla e quem opera; o que a empresa nao preencheu fica nulo', async () => {
      prisma.clinica.findUniqueOrThrow.mockResolvedValue({
        nome: 'Sorriso Centro',
        fusoHorario: 'America/Sao_Paulo',
        razaoSocial: 'Sorriso Centro Odontologia Ltda',
        documento: '12ABC34501DE35',
        encarregadoNome: null,
        privacidadeContato: null,
        assistente: null,
        recursos: null,
      });

      const { dados } = await servico.exportacao(CLINICA, 'cliente-1', AGORA);

      expect(dados.responsaveis).toEqual({
        controlador: {
          nome: 'Sorriso Centro',
          razaoSocial: 'Sorriso Centro Odontologia Ltda',
          documento: '12.ABC.345/01DE-35',
          encarregado: null,
          contato: null,
        },
        operador: {
          nome: 'Plataforma Exemplo',
          documento: '11.222.333/0001-81',
          encarregado: null,
          contato: 'dpo@plataforma.test',
        },
      });
    });

    it('sem servidor de IA nem de transcricao, so a Meta e o provedor', async () => {
      const { dados } = await servico.exportacao(CLINICA, 'cliente-1', AGORA);

      expect(dados.compartilhamento.map((item) => item.com)).toEqual([
        'Meta (WhatsApp)',
        'Provedor do servidor onde o sistema roda',
      ]);
    });

    it('o servidor de IA entra se o assistente leu as conversas desta pessoa', async () => {
      configuracoes.ia = { url: 'https://ia.exemplo.com/v1/chat/completions' };
      sugestaoDoAssistente.count.mockResolvedValue(2);

      const { dados } = await servico.exportacao(CLINICA, 'cliente-1', AGORA);

      expect(dados.compartilhamento[2].com).toBe(
        'Servidor de inteligência artificial (ia.exemplo.com)',
      );
      expect(dados.compartilhamento[2].para).toMatch(/nome e telefone não são enviados/);
      expect(sugestaoDoAssistente.count).toHaveBeenCalledWith({
        where: { conversa: { clienteId: 'cliente-1' } },
      });
    });

    it('servidor configurado, mas sem uso e com tudo desligado, nao entra', async () => {
      configuracoes.ia = { url: 'https://ia.exemplo.com/v1' };
      configuracoes.transcricao = { url: 'https://stt.exemplo.com/v1' };

      const { dados } = await servico.exportacao(CLINICA, 'cliente-1', AGORA);

      expect(dados.compartilhamento).toHaveLength(2);
    });

    it('a transcricao entra quando esta ligada na empresa', async () => {
      configuracoes.transcricao = { url: 'https://stt.exemplo.com/v1/audio' };
      prisma.clinica.findUniqueOrThrow.mockResolvedValue({
        nome: 'Sorriso Centro',
        fusoHorario: 'America/Sao_Paulo',
        razaoSocial: null,
        documento: null,
        encarregadoNome: null,
        privacidadeContato: null,
        assistente: null,
        recursos: { transcricaoDeAudio: true },
      });

      const { dados } = await servico.exportacao(CLINICA, 'cliente-1', AGORA);

      expect(dados.compartilhamento[2]).toEqual({
        com: 'Servidor de transcrição (stt.exemplo.com)',
        para: 'converter os seus áudios em texto para a equipe ler',
      });
    });

    it('o prazo de guarda e o da situacao da pessoa', async () => {
      const lead = (await servico.exportacao(CLINICA, 'cliente-1', AGORA)).dados.guarda;
      expect(lead.regra).toBe('lead');
      expect(lead.descricao).toMatch(/até 24 meses depois do último contato/);

      agendamento.findMany.mockResolvedValue([
        {
          inicioEm: new Date('2026-11-10T13:00:00Z'),
          duracaoMinutos: 30,
          status: 'ATENDIDO',
          dentista: { nome: 'Dra. Lia' },
          procedimento: 'Limpeza',
          observacao: null,
          valor: null,
          lembreteEnviadoEm: null,
        },
      ]);
      const paciente = (await servico.exportacao(CLINICA, 'cliente-1', AGORA)).dados
        .guarda;
      expect(paciente.regra).toBe('paciente');
      expect(paciente.descricao).toMatch(/até 60 meses/);

      cliente.findUnique.mockResolvedValue({
        ...cadastro,
        consentimentoEm: null,
        consentimentoRecusadoEm: new Date('2026-12-01T10:00:00Z'),
      });
      const recusa = (await servico.exportacao(CLINICA, 'cliente-1', AGORA)).dados.guarda;
      expect(recusa).toMatchObject({ regra: 'recusa' });
      expect(recusa.descricao).toMatch(/30 dias depois da recusa/);
    });
  });

  describe('achar o titular do pedido (Lote 11)', () => {
    const pessoa = (id: string, nome: string | null, telefone: string) => ({
      id,
      nome,
      telefone,
      criadoEm: new Date('2026-11-01T12:59:00Z'),
      statusFunil: 'NOVO_LEAD',
    });

    it('telefone com ou sem o nono digito acha o mesmo cadastro', async () => {
      cliente.findMany.mockResolvedValue([
        pessoa('a', 'Maria', '551187654321'),
        pessoa('b', 'Outra pessoa', '552187654321'),
      ]);

      const comNono = await servico.buscar(CLINICA, '(11) 98765-4321');

      expect(cliente.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { anonimizadoEm: null, telefone: { endsWith: '87654321' } },
        }),
      );
      expect(comNono.clientes).toEqual([
        {
          id: 'a',
          nome: 'Maria',
          telefone: '551187654321',
          cadastradoEm: '2026-11-01T12:59:00.000Z',
          etapa: 'Novo contato',
        },
      ]);

      const semNono = await servico.buscar(CLINICA, '11 8765-4321');
      expect(semNono.clientes.map((c) => c.id)).toEqual(['a']);

      const soOsOito = await servico.buscar(CLINICA, '8765-4321');
      expect(soOsOito.clientes.map((c) => c.id)).toEqual(['a', 'b']);
    });

    it('nome sem acento acha o nome decifrado, e so entre os nao anonimizados', async () => {
      cliente.findMany.mockResolvedValue([
        pessoa('a', 'José da Conceição', '5511900000001'),
        pessoa('b', null, '5511900000002'),
        pessoa('c', 'Joana', '5511900000003'),
      ]);

      const resultado = await servico.buscar(CLINICA, 'conceicao');

      expect(resultado).toEqual({
        clientes: [expect.objectContaining({ id: 'a', nome: 'José da Conceição' })],
        buscaPorNomeLimitada: false,
      });
      expect(cliente.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { anonimizadoEm: null },
          take: CADASTROS_NA_BUSCA_POR_NOME,
        }),
      );
    });

    it('avisa quando a busca por nome chegou ao limite de cadastros olhados', async () => {
      cliente.findMany.mockResolvedValue(
        Array.from({ length: CADASTROS_NA_BUSCA_POR_NOME }, (_, i) =>
          pessoa(String(i), 'Fulano', `55119000${String(i).padStart(5, '0')}`),
        ),
      );

      const resultado = await servico.buscar(CLINICA, 'beltrano');

      expect(resultado).toEqual({ clientes: [], buscaPorNomeLimitada: true });
    });

    it('recusa termo curto ou so com poucos digitos', async () => {
      await expect(servico.buscar(CLINICA, 'jo')).rejects.toThrow(
        'Digite ao menos 3 letras do nome ou o telefone com DDD',
      );
      await expect(servico.buscar(CLINICA, '1234')).rejects.toThrow(
        'Digite ao menos 3 letras do nome ou o telefone com DDD',
      );
      expect(cliente.findMany).not.toHaveBeenCalled();
    });
  });

  describe('o .zip da copia (Lote 11)', () => {
    let pasta: string;

    beforeAll(() => {
      pasta = mkdtempSync(join(tmpdir(), 'titular-'));
      writeFileSync(join(pasta, '1.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    });

    afterAll(() => rmSync(pasta, { recursive: true, force: true }));

    async function nomesNoZip(partes: AsyncGenerator<Buffer>) {
      const lista: Buffer[] = [];
      for await (const parte of partes) lista.push(parte);
      const zip = Buffer.concat(lista);
      const fim = zip.length - 22;
      let central = zip.readUInt32LE(fim + 16);
      const arquivos: Record<string, Buffer> = {};

      for (let i = 0; i < zip.readUInt16LE(fim + 10); i++) {
        const metodo = zip.readUInt16LE(central + 10);
        const tamanho = zip.readUInt32LE(central + 20);
        const nome = zip.toString('utf8', central + 46, central + 46 + zip.readUInt16LE(central + 28));
        const local = zip.readUInt32LE(central + 42);
        const inicio = local + 30 + zip.readUInt16LE(local + 26);
        const dados = zip.subarray(inicio, inicio + tamanho);
        arquivos[nome] = metodo === 8 ? inflateRawSync(dados) : dados;
        central += 46 + zip.readUInt16LE(central + 28);
      }

      return arquivos;
    }

    it('leva a declaracao, o dados.json e os arquivos, e audita o motivo antes', async () => {
      midia.caminhoNoDisco.mockImplementation((relativo: string | null) =>
        relativo === 'c/1.jpg' ? join(pasta, '1.jpg') : relativo ? join(pasta, 'sumiu.jpg') : null,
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
          ],
        },
      ]);

      const { nome, partes } = await servico.pacote(
        CLINICA,
        'cliente-1',
        { id: 'u1', email: 'admin@empresa.test' },
        'Pedido por WhatsApp em 10/12',
        AGORA,
      );

      expect(nome).toBe('dados-2026-12-10-cliente-.zip');
      expect(auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({
          acao: 'LGPD copia dos dados a pedido do titular',
          recurso: 'cliente',
          recursoId: 'cliente-1',
          usuarioEmail: 'admin@empresa.test',
          detalhes: { motivo: 'Pedido por WhatsApp em 10/12', arquivos: 1 },
        }),
      );

      const arquivos = await nomesNoZip(partes);

      expect(Object.keys(arquivos)).toEqual([
        'declaracao.html',
        'dados.json',
        'arquivos/2026-11-01-foto.jpg',
      ]);
      expect(arquivos['declaracao.html'].toString('utf8')).toContain('Maria das Dores');
      expect(JSON.parse(arquivos['dados.json'].toString('utf8')).cadastro.nome).toBe(
        'Maria das Dores',
      );
      expect([...arquivos['arquivos/2026-11-01-foto.jpg']]).toEqual([0xff, 0xd8, 0xff, 0xd9]);
    });

    it('anonimizado e 409 e nao deixa rastro de entrega na auditoria', async () => {
      cliente.findUnique.mockResolvedValue({
        ...cadastro,
        anonimizadoEm: new Date('2026-10-05T03:00:00Z'),
      });

      await expect(
        servico.pacote(CLINICA, 'cliente-1', { id: 'u1', email: 'a@b.test' }, 'Pedido do titular', AGORA),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(auditoria.registrar).not.toHaveBeenCalled();
    });

    it('recusa antes de comecar o que nao cabe num .zip simples', async () => {
      // O limite em si esta no zip.spec; aqui, que o servico pergunta antes.
      const cabe = jest.spyOn(zip, 'cabeNoZip').mockReturnValue(false);

      await expect(
        servico.pacote(CLINICA, 'cliente-1', { id: 'u1', email: 'a@b.test' }, 'Pedido do titular', AGORA),
      ).rejects.toBeInstanceOf(PayloadTooLargeException);
      expect(auditoria.registrar).not.toHaveBeenCalled();
      expect(cabe).toHaveBeenCalledWith(2, 0);
      cabe.mockRestore();
    });
  });

  it('o titulo do anuncio vem do headline ou, sem ele, do link', () => {
    expect(tituloDoAnuncio({ headline: ' Promo ', source_url: 'https://a' })).toBe('Promo');
    expect(tituloDoAnuncio({ source_url: 'https://a' })).toBe('https://a');
    expect(tituloDoAnuncio({ headline: '' })).toBeNull();
    expect(tituloDoAnuncio(null)).toBeNull();
  });
});
