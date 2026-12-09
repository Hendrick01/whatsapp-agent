import {
  CONFIG_PADRAO,
  ConfigDoAssistente,
  LeituraDoModelo,
  MENSAGENS_NO_CONTEXTO,
  NOMES_DAS_CONFIRMACOES,
  assuntosNasPalavras,
  configGuardada,
  decidir,
  falaDeSaude,
  falasParaOModelo,
  instrucoes,
  lerResposta,
  minimizar,
  problemaNaAlteracao,
} from './assistente';

const FATOS = {
  endereco: 'Rua das Flores, 100, Centro. Estacionamento conveniado em frente.',
  horario: 'Segunda a sexta, das 8h às 18h. Sábado, das 8h às 12h.',
  convenios: '',
  pagamento: 'Pix, dinheiro e cartão em até 10x.',
};

const leitura = (parcial: Partial<LeituraDoModelo> = {}): LeituraDoModelo => ({
  resposta: 'Ficamos na Rua das Flores, 100.',
  assunto: 'endereco',
  variosAssuntos: false,
  saude: false,
  noFormato: true,
  ...parcial,
});

const sozinha = (
  textoDoPaciente: string,
  parcial: Partial<Parameters<typeof decidir>[0]> = {},
) =>
  decidir({
    modo: 'SOZINHA',
    fatos: FATOS,
    textoDoPaciente,
    leitura: leitura(),
    conversaComAtendente: false,
    sozinhasNasUltimas24h: 0,
    ...parcial,
  });

describe('assistente de IA (Lote 3)', () => {
  describe('configGuardada', () => {
    it('sem nada gravado, desligado e sem fatos', () => {
      expect(configGuardada(null)).toEqual(CONFIG_PADRAO);
    });

    it('modo ligado sem confirmacao registrada volta a desligado', () => {
      expect(configGuardada({ modo: 'SOZINHA' }).modo).toBe('DESLIGADO');
    });

    it('le o que serve e ignora o resto', () => {
      const config = configGuardada({
        modo: 'COPILOTO',
        fatos: { endereco: 'Rua A', inventado: 'x', horario: 3 },
        confirmacao: { usuarioId: 'u1', em: '2026-12-09T10:00:00.000Z' },
      });

      expect(config.modo).toBe('COPILOTO');
      expect(config.fatos).toEqual({
        ...CONFIG_PADRAO.fatos,
        endereco: 'Rua A',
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
      [{ fatos: [] }, /como um objeto/],
      [{ fatos: { estoque: 'x' } }, /Assunto desconhecido/],
      [{ fatos: { endereco: 1 } }, /como texto/],
      [{ fatos: { endereco: 'x'.repeat(601) } }, /passou de 600/],
      [{ confirmacoes: ['outra'] }, /Confirmação desconhecida/],
    ])('%j', (alteracao, esperado) => {
      expect(problemaNaAlteracao(alteracao, atual)).toMatch(esperado);
    });

    it('desligar e editar fatos nao pedem confirmacao', () => {
      expect(
        problemaNaAlteracao(
          { modo: 'DESLIGADO', fatos: { endereco: 'Rua B' } },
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

    it.each([
      ['Qual o endereço?', ['endereco']],
      ['Onde fica a clínica?', ['endereco']],
      ['Vocês abrem sábado?', ['horario']],
      ['Que horas fecha?', ['horario']],
      ['Aceitam Unimed?', ['convenios']],
      ['Dá para parcelar no cartão?', ['pagamento']],
      ['Qual o endereço e o horário?', ['endereco', 'horario']],
      ['Quero marcar uma limpeza', []],
    ])('"%s" fala de %j', (texto, esperado) => {
      expect(assuntosNasPalavras(texto)).toEqual(esperado);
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

  it('as instrucoes levam os fatos e marcam o que falta', () => {
    const texto = instrucoes({
      empresa: 'Clínica Sorriso',
      perfil: CONFIG_PADRAO.perfil,
      fatos: FATOS,
      servicos: ['Limpeza', 'Implante'],
    });

    expect(texto).toContain('Clínica Sorriso');
    expect(texto).toContain('Endereço e como chegar: Rua das Flores, 100');
    expect(texto).toContain('Convênios aceitos: (não informado)');
    expect(texto).toContain('Serviços do menu: Limpeza, Implante.');
    expect(texto).toMatch(/Nunca oriente sobre sintoma/);
  });

  describe('secretaria padrao, sem ramo (Lote 6)', () => {
    it('nao supoe clinica nem paciente: e uma secretaria nova', () => {
      const texto = instrucoes({
        empresa: 'Loja da Bia',
        perfil: CONFIG_PADRAO.perfil,
        fatos: FATOS,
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
        fatos: FATOS,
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
          'Claro! {"resposta": "Ficamos na Rua A.", "assunto": "endereco", "variosAssuntos": false, "saude": false} Obrigado',
        ),
      ).toEqual({
        resposta: 'Ficamos na Rua A.',
        assunto: 'endereco',
        variosAssuntos: false,
        saude: false,
        noFormato: true,
      });
    });

    it('assunto fora da lista vira nenhum', () => {
      expect(
        lerResposta(
          '{"resposta": "Oi", "assunto": "preco", "variosAssuntos": false, "saude": false}',
        ).assunto,
      ).toBeNull();
    });

    it.each([
      'Ficamos na Rua A.',
      '{"resposta": "Oi"}',
      '{"resposta": "Oi", "assunto": "endereco", "variosAssuntos": "nao", "saude": false}',
      '{quebrado',
    ])('fora do formato vira sugestao no lado seguro: %s', (conteudo) => {
      const lida = lerResposta(conteudo);

      expect(lida.noFormato).toBe(false);
      expect(lida.saude).toBe(true);
      expect(lida.resposta).toBe(conteudo.trim());
    });
  });

  describe('decidir', () => {
    it('pergunta de fato fixo sai sozinha, com o texto do arquivo de fatos', () => {
      expect(sozinha('Qual o endereço de vocês?')).toEqual({
        tipo: 'enviar',
        assunto: 'endereco',
        texto: FATOS.endereco,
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
        'Não é pergunta de fato fixo',
        { leitura: leitura({ variosAssuntos: true }) },
      ],
      [
        'Qual o endereço?',
        'Não é pergunta de fato fixo',
        { leitura: leitura({ assunto: null }) },
      ],
      // O modelo achou endereco; o paciente nao usou nenhuma pista dele.
      [
        'Quero marcar uma consulta',
        'Assunto não confirmado nas palavras do paciente',
        {},
      ],
      [
        'Qual o endereço e o horário?',
        'Assunto não confirmado nas palavras do paciente',
        {},
      ],
      [
        'Aceitam Unimed?',
        'Fato não preenchido',
        { leitura: leitura({ assunto: 'convenios' }) },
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
