import {
  CONFIG_PADRAO,
  ConfigDoAssistente,
  LeituraDoModelo,
  MENSAGENS_NO_CONTEXTO,
  NOMES_DAS_CONFIRMACOES,
  configGuardada,
  decidir,
  falaDeSaude,
  falasParaOModelo,
  instrucoes,
  lerResposta,
  minimizar,
  problemaNaAlteracao,
} from './assistente';
import { ItemDeConhecimento } from './conhecimento';

const item = (
  titulo: string,
  conteudo: string,
  parcial: Partial<ItemDeConhecimento> = {},
): ItemDeConhecimento => ({
  id: titulo,
  tipo: 'POLITICA',
  titulo,
  conteudo,
  palavrasChave: [],
  respondeSozinha: true,
  atualizadoEm: new Date('2026-12-01T00:00:00.000Z'),
  ...parcial,
});

// Como os fatos antigos chegam depois da migração do Lote 6.
const ENDERECO = item(
  'Endereço e como chegar',
  'Rua das Flores, 100, Centro. Estacionamento conveniado em frente.',
  {
    tipo: 'OUTRO',
    palavrasChave: ['endereco', 'localizacao', 'chegar', 'estacionamento'],
  },
);
const HORARIO = item(
  'Horário de funcionamento',
  'Segunda a sexta, das 8h às 18h. Sábado, das 8h às 12h.',
  { tipo: 'OUTRO', palavrasChave: ['horario', 'hora', 'abre', 'sabado'] },
);
const PAGAMENTO = item(
  'Formas de pagamento',
  'Pix, dinheiro e cartão em até 10x.',
  { palavrasChave: ['pagamento', 'cartao', 'pix', 'parcelar'] },
);
const VESTIDO = item('Vestido floral', 'R$ 189, do P ao GG.', {
  tipo: 'PRODUTO',
  respondeSozinha: false,
});
const BASE = [ENDERECO, HORARIO, PAGAMENTO, VESTIDO];

const leitura = (parcial: Partial<LeituraDoModelo> = {}): LeituraDoModelo => ({
  resposta: 'Ficamos na Rua das Flores, 100.',
  conhecimento: 1,
  variosAssuntos: false,
  saude: false,
  noFormato: true,
  ...parcial,
});

const sozinha = (
  textoDoCliente: string,
  parcial: Partial<Parameters<typeof decidir>[0]> = {},
) =>
  decidir({
    modo: 'SOZINHA',
    textoDoCliente,
    leitura: leitura(),
    usados: [ENDERECO],
    base: BASE,
    conversaComAtendente: false,
    sozinhasNasUltimas24h: 0,
    ...parcial,
  });

describe('assistente de IA (Lote 3)', () => {
  describe('configGuardada', () => {
    it('sem nada gravado, desligado', () => {
      expect(configGuardada(null)).toEqual(CONFIG_PADRAO);
    });

    it('modo ligado sem confirmacao registrada volta a desligado', () => {
      expect(configGuardada({ modo: 'SOZINHA' }).modo).toBe('DESLIGADO');
    });

    it('le o que serve e ignora o resto, inclusive os fatos antigos (Lote 6)', () => {
      const config = configGuardada({
        modo: 'COPILOTO',
        fatos: { endereco: 'Rua A' },
        inventado: 'x',
        confirmacao: { usuarioId: 'u1', em: '2026-12-09T10:00:00.000Z' },
      });

      expect(config).toEqual({
        modo: 'COPILOTO',
        perfil: CONFIG_PADRAO.perfil,
        confirmacao: { usuarioId: 'u1', em: '2026-12-09T10:00:00.000Z' },
      });
    });
  });

  describe('problemaNaAlteracao', () => {
    const atual = CONFIG_PADRAO;

    it('ligar pela primeira vez exige as quatro confirmacoes', () => {
      expect(problemaNaAlteracao({ modo: 'SOMBRA' }, atual)).toMatch(
        /confirme os quatro itens/,
      );
      expect(
        problemaNaAlteracao(
          { modo: 'SOMBRA', confirmacoes: NOMES_DAS_CONFIRMACOES.slice(1) },
          atual,
        ),
      ).toMatch(/confirme os quatro itens/);
      expect(
        problemaNaAlteracao(
          { modo: 'SOMBRA', confirmacoes: NOMES_DAS_CONFIRMACOES },
          atual,
        ),
      ).toBeNull();
    });

    it('com confirmacao registrada, troca de modo sem pedir de novo', () => {
      const confirmada: ConfigDoAssistente = {
        ...atual,
        confirmacao: { usuarioId: 'u1', em: '2026-12-09T10:00:00.000Z' },
      };

      expect(problemaNaAlteracao({ modo: 'SOZINHA' }, confirmada)).toBeNull();
    });

    it.each([
      [{ modo: 'TURBO' }, /Modo desconhecido/],
      [{ confirmacoes: ['outra'] }, /Confirmação desconhecida/],
    ])('%j', (alteracao, esperado) => {
      expect(problemaNaAlteracao(alteracao, atual)).toMatch(esperado);
    });

    it('desligar e editar o perfil nao pedem confirmacao', () => {
      expect(
        problemaNaAlteracao(
          { modo: 'DESLIGADO', perfil: { ramo: 'padaria' } },
          atual,
        ),
      ).toBeNull();
    });
  });

  describe('travas que o codigo aplica, sem depender do modelo', () => {
    it.each([
      'Estou com dor de dente',
      'meu dente está doendo muito',
      'a gengiva sangrou',
      'ficou inchado depois da extração',
      'é urgente!',
      'posso tomar remédio antes?',
      'estou grávida, posso fazer?',
      'quebrou um pedaço do dente',
      'quando tiro os pontos?',
    ])('"%s" e assunto de saude', (texto) => {
      expect(falaDeSaude(texto)).toBe(true);
    });

    it.each([
      'Qual o endereço de vocês?',
      'Vocês abrem sábado?',
      'Aceita pix?',
      'Onde fica a clínica?',
    ])('"%s" nao e assunto de saude', (texto) => {
      expect(falaDeSaude(texto)).toBe(false);
    });


    it('mascara telefone, CPF e e-mail antes de sair daqui', () => {
      expect(
        minimizar(
          'Meu número é (11) 98765-4321, CPF 123.456.789-09, e-mail ana@exemplo.com.br, 2 filhos',
        ),
      ).toBe('Meu número é [número], CPF [número], e-mail [e-mail], 2 filhos');
    });
  });

  describe('falasParaOModelo', () => {
    it('so as ultimas falas, sem nota interna nem sistema, com midia como marcador', () => {
      const falas = [
        ...Array.from({ length: 12 }, (_, i) => ({
          remetente: 'CLIENTE' as const,
          tipo: 'TEXTO',
          texto: `mensagem ${i}`,
          interna: false,
        })),
        {
          remetente: 'SISTEMA' as const,
          tipo: 'TEXTO',
          texto: 'Assumida por Ana',
          interna: true,
        },
        {
          remetente: 'ATENDENTE' as const,
          tipo: 'TEXTO',
          texto: 'nota da equipe',
          interna: true,
        },
        {
          remetente: 'CLIENTE' as const,
          tipo: 'AUDIO',
          texto: null,
          interna: false,
        },
        {
          remetente: 'BOT' as const,
          tipo: 'TEXTO',
          texto: 'Ligue 11987654321',
          interna: false,
        },
      ];

      const resultado = falasParaOModelo(falas);

      expect(resultado).toHaveLength(MENSAGENS_NO_CONTEXTO);
      expect(resultado.at(-2)).toEqual({ role: 'user', content: '[áudio]' });
      expect(resultado.at(-1)).toEqual({
        role: 'assistant',
        content: 'Ligue [número]',
      });
      expect(JSON.stringify(resultado)).not.toMatch(/Assumida|nota da equipe/);
    });
  });

  it('as instrucoes levam servicos, conhecimentos numerados e o contrato (Lote 6)', () => {
    const texto = instrucoes({
      empresa: 'Clínica Sorriso',
      perfil: CONFIG_PADRAO.perfil,
      servicos: ['Limpeza', 'Implante'],
      conhecimentos: [ENDERECO],
    });

    expect(texto).toContain('Clínica Sorriso');
    expect(texto).toContain('Serviços do menu: Limpeza, Implante.');
    expect(texto).toContain('[1] Outro · Endereço e como chegar: Rua das Flores');
    expect(texto).toContain('"conhecimento": <número do item, ou 0>');
    expect(texto).not.toMatch(/Fatos da empresa|"assunto"/);
    expect(texto).toMatch(/Nunca oriente sobre sintoma/);
  });

  describe('secretaria padrao, sem ramo (Lote 6)', () => {
    it('nao supoe clinica nem paciente: e uma secretaria nova', () => {
      const texto = instrucoes({
        empresa: 'Loja da Bia',
        perfil: CONFIG_PADRAO.perfil,
        servicos: [],
      });

      expect(texto).toContain('Você é a secretária de atendimento da Loja da Bia');
      expect(texto).toContain('Você é nova na empresa');
      expect(texto).toMatch(/Se não souber, diga que vai confirmar com a equipe/);
      expect(texto).not.toMatch(/odontol|clínica|paciente|consulta/i);
      // Sem menu de servicos, a linha nem aparece.
      expect(texto).not.toContain('Serviços do menu');
    });

    it('o ramo e o tom da empresa entram quando preenchidos', () => {
      const texto = instrucoes({
        empresa: 'Escritório Lima',
        perfil: { ramo: 'advocacia trabalhista', tom: 'FORMAL' },
        servicos: [],
      });

      expect(texto).toContain('A empresa: advocacia trabalhista.');
      expect(texto).toContain('formal, tratando o cliente por senhor ou senhora');
    });

    it('perfil guardado e lido com padrao para o que nao serve', () => {
      expect(configGuardada(null).perfil).toEqual({ ramo: '', tom: 'CORDIAL' });
      expect(
        configGuardada({ perfil: { ramo: 'padaria', tom: 'GRITANDO' } }).perfil,
      ).toEqual({ ramo: 'padaria', tom: 'CORDIAL' });
    });

    it('valida o ramo e o tom na alteracao', () => {
      expect(
        problemaNaAlteracao({ perfil: { ramo: 'x'.repeat(81) } }, CONFIG_PADRAO),
      ).toMatch(/80 caracteres/);
      expect(
        problemaNaAlteracao({ perfil: { tom: 'GRITANDO' } }, CONFIG_PADRAO),
      ).toMatch(/Tom desconhecido/);
      expect(
        problemaNaAlteracao(
          { perfil: { ramo: 'padaria', tom: 'DESCONTRAIDO' } },
          CONFIG_PADRAO,
        ),
      ).toBeNull();
    });
  });

  describe('lerResposta', () => {
    it('le o JSON, mesmo com texto em volta', () => {
      expect(
        lerResposta(
          'Claro! {"resposta": "Ficamos na Rua A.", "conhecimento": 2, "variosAssuntos": false, "saude": false} Obrigado',
        ),
      ).toEqual({
        resposta: 'Ficamos na Rua A.',
        conhecimento: 2,
        variosAssuntos: false,
        saude: false,
        noFormato: true,
      });
    });

    it.each([
      ['"2"', 2],
      ['0', null],
      ['-1', null],
      ['1.5', null],
      ['"endereco"', null],
      ['null', null],
    ])('conhecimento %s vira %j', (valor, esperado) => {
      expect(
        lerResposta(
          `{"resposta": "Oi", "conhecimento": ${valor}, "variosAssuntos": false, "saude": false}`,
        ).conhecimento,
      ).toBe(esperado);
    });

    it('sem conhecimento, continua no formato', () => {
      const lida = lerResposta(
        '{"resposta": "Oi", "variosAssuntos": false, "saude": false}',
      );

      expect(lida.noFormato).toBe(true);
      expect(lida.conhecimento).toBeNull();
    });

    it.each([
      'Ficamos na Rua A.',
      '{"resposta": "Oi"}',
      '{"resposta": "Oi", "conhecimento": 1, "variosAssuntos": "nao", "saude": false}',
      '{quebrado',
    ])('fora do formato vira sugestao no lado seguro: %s', (conteudo) => {
      const lida = lerResposta(conteudo);

      expect(lida.noFormato).toBe(false);
      expect(lida.saude).toBe(true);
      expect(lida.conhecimento).toBeNull();
      expect(lida.resposta).toBe(conteudo.trim());
    });
  });

  describe('decidir (Lote 6: so com conhecimento liberado)', () => {
    it('pergunta que bate com um conhecimento liberado sai sozinha, com o texto dele', () => {
      expect(sozinha('Qual o endereço de vocês?')).toEqual({
        tipo: 'enviar',
        conhecimento: ENDERECO,
        texto: ENDERECO.conteudo,
      });
    });

    it('a palavra-chave tambem confirma, e o modelo cita pelo numero recebido', () => {
      expect(
        sozinha('Dá para parcelar no cartão?', {
          usados: [HORARIO, PAGAMENTO],
          leitura: leitura({ conhecimento: 2 }),
        }),
      ).toEqual({
        tipo: 'enviar',
        conhecimento: PAGAMENTO,
        texto: PAGAMENTO.conteudo,
      });
    });

    it('sombra e copiloto nunca enviam', () => {
      expect(sozinha('Qual o endereço?', { modo: 'SOMBRA' })).toEqual({
        tipo: 'sugerir',
        motivo: null,
      });
      expect(sozinha('Qual o endereço?', { modo: 'COPILOTO' }).tipo).toBe(
        'sugerir',
      );
    });

    it.each<[string, string, Partial<Parameters<typeof decidir>[0]>]>([
      [
        'Qual o endereço?',
        'Conversa com atendente',
        { conversaComAtendente: true },
      ],
      [
        'Qual o endereço?',
        'Modelo respondeu fora do formato',
        { leitura: leitura({ noFormato: false }) },
      ],
      [
        'Qual o endereço?',
        'Assunto de saúde',
        { leitura: leitura({ saude: true }) },
      ],
      // O modelo disse que nao e saude; a lista do codigo vence.
      ['Qual o endereço? Estou com muita dor', 'Assunto de saúde', {}],
      [`Qual o endereço? ${'a'.repeat(200)}`, 'Mensagem longa', {}],
      [
        'Qual o endereço?',
        'Nenhum conhecimento responde sozinho',
        { leitura: leitura({ variosAssuntos: true }) },
      ],
      [
        'Qual o endereço?',
        'Nenhum conhecimento responde sozinho',
        { leitura: leitura({ conhecimento: null }) },
      ],
      [
        'Qual o endereço?',
        'Modelo citou um item que não recebeu',
        { leitura: leitura({ conhecimento: 3 }) },
      ],
      // Produto sem a marca: so a equipe responde.
      [
        'Quanto custa o vestido floral?',
        'Conhecimento não liberado para responder sozinha',
        { usados: [VESTIDO] },
      ],
      // O modelo achou endereco; o cliente nao usou palavra dele.
      [
        'Quero falar com alguém',
        'Pergunta não confirmada nas palavras do cliente',
        {},
      ],
      // Dois conhecimentos empatados pelas palavras.
      [
        'Qual o endereço e o horário?',
        'Pergunta não confirmada nas palavras do cliente',
        {},
      ],
      // So bateu no meio do texto ("Centro"), nao no titulo nem na chave.
      [
        'Fica no Centro?',
        'Pergunta não confirmada nas palavras do cliente',
        {},
      ],
      [
        'Qual o endereço?',
        'Limite de respostas sozinhas na conversa',
        { sozinhasNasUltimas24h: 3 },
      ],
    ])('"%s" fica como sugestao: %s', (texto, motivo, parcial) => {
      expect(sozinha(texto, parcial)).toEqual({ tipo: 'sugerir', motivo });
    });
  });
});
