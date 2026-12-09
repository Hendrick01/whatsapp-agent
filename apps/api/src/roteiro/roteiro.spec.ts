import { Textos } from '../atendimento/triagem.mensagens';
import {
  CORPO_INTERATIVO_MAXIMO,
  mudancas,
  problemaNoModelo,
  renderizar,
  ROTEIRO_PADRAO,
  roteiroGuardado,
  roteiroPadrao,
  textoDoBot,
  validarRoteiro,
} from './roteiro';

describe('modelo do roteiro (Lote 7)', () => {
  const RAMO = /\bdent|implante|c[aá]rie|canal|siso|pr[oó]tese|ortodon|clareamento|paciente|cl[ií]nica|consulta|tratamento/i;

  it('empresa nova comeca no geral, sem supor ramo', () => {
    const geral = roteiroPadrao('GERAL');

    expect(geral).toBe(ROTEIRO_PADRAO);
    expect(geral.servicos.map((s) => s.titulo)).toEqual([
      'Orçamento ou compra',
      'Tirar uma dúvida',
      'Pedido já feito',
      'Outro assunto',
    ]);
    expect(geral.rotuloLista).toBe('Ver opções');
    for (const texto of Object.values(geral.textos)) {
      expect(texto).not.toMatch(RAMO);
    }
    for (const { titulo, descricao } of geral.servicos) {
      expect(`${titulo} ${descricao ?? ''}`).not.toMatch(RAMO);
    }
  });

  it('quem ja usava fica com a lista de dentista e o botao "Ver serviços"', () => {
    const antigo = roteiroPadrao('ODONTOLOGIA');

    expect(antigo.servicos[0]).toEqual({
      id: 'trat_limpeza',
      titulo: 'Limpeza e prevenção',
    });
    expect(antigo.servicos.map((s) => s.id)).toContain('trat_implante');
    expect(antigo.rotuloLista).toBe('Ver serviços');
  });

  it('os dois padroes passam na propria validacao, baloes inclusive', () => {
    for (const modelo of ['GERAL', 'ODONTOLOGIA'] as const) {
      expect(
        validarRoteiro(roteiroPadrao(modelo), modelo).problemas,
      ).toEqual([]);
    }
  });

  it('versao guardada sem algum texto completa com o padrao do modelo da empresa', () => {
    const guardado = { textos: { handoff: 'Já te passo para a equipe.' } };

    const antigo = roteiroGuardado(guardado, 'ODONTOLOGIA');
    expect(antigo.textos.handoff).toBe('Já te passo para a equipe.');
    expect(antigo.textos.saudacao).toContain('duas perguntas');
    expect(antigo.servicos).toEqual(roteiroPadrao('ODONTOLOGIA').servicos);

    const novo = roteiroGuardado(guardado, 'GERAL');
    expect(novo.textos.saudacao).toContain('umas perguntas');
    expect(novo.servicos).toEqual(roteiroPadrao('GERAL').servicos);
  });

  it('{clinica}, o nome antigo da variavel, continua valendo como {empresa}', () => {
    const { roteiro, problemas } = validarRoteiro({
      textos: { saudacao: 'Oi! Aqui é a {clinica}.' },
    });

    expect(problemas).toEqual([]);
    expect(roteiro.textos.saudacao).toBe('Oi! Aqui é a {empresa}.');
    expect(textoDoBot(roteiro, 'saudacao', { empresa: 'Loja Flor' })).toBe(
      'Oi! Aqui é a Loja Flor.',
    );
  });

  it('salvar sem a lista usa a do modelo da empresa', () => {
    const { roteiro } = validarRoteiro({ textos: {} }, 'ODONTOLOGIA');

    expect(roteiro.servicos).toEqual(roteiroPadrao('ODONTOLOGIA').servicos);
    expect(roteiro.rotuloLista).toBe('Ver serviços');
  });
});

describe('roteiro do bot (Lote 3)', () => {
  describe('renderizar', () => {
    it('troca as variaveis', () => {
      expect(
        renderizar('Oi, {nome}! Aqui é a {empresa}.', {
          nome: 'Ana',
          empresa: 'Sorriso',
        }),
      ).toBe('Oi, Ana! Aqui é a Sorriso.');
    });

    it('trecho entre colchetes some quando falta uma variavel dele', () => {
      const modelo = '[Obrigado, {nome}! ]Qual a sua idade?';

      expect(renderizar(modelo, { nome: 'Ana' })).toBe(
        'Obrigado, Ana! Qual a sua idade?',
      );
      expect(renderizar(modelo, {})).toBe('Qual a sua idade?');
      expect(renderizar(modelo, { nome: '   ' })).toBe('Qual a sua idade?');
    });

    it('trecho entre colchetes sem variavel fica sempre', () => {
      expect(renderizar('Olá[ e bem-vindo]!', {})).toBe('Olá e bem-vindo!');
    });

    it('nao deixa espaco duplo nem nas pontas, e preserva quebra de linha', () => {
      expect(renderizar('Oi [{nome}] tudo bem?\nAté já ', {})).toBe(
        'Oi tudo bem?\nAté já',
      );
    });
  });

  describe('problemaNoModelo', () => {
    it.each([
      ['Oi {nome}', ['nome'], null],
      ['Oi [{nome}', ['nome'], 'Tem um "[" sem o "]" depois'],
      ['Oi {nome}]', ['nome'], 'Tem um "]" sem o "[" antes'],
      ['[a [b] c]', [], 'Colchete dentro de colchete não vale'],
      [
        'Oi {paciente}',
        ['nome'],
        '{paciente} não existe neste texto; use {nome}',
      ],
      ['Oi {nome}', [], '{nome} não existe neste texto, que não usa variáveis'],
      [
        'Oi {nome',
        ['nome'],
        'Tem uma chave solta; variáveis se escrevem assim: {nome}',
      ],
    ])('%s', (modelo, permitidas, esperado) => {
      expect(problemaNoModelo(modelo, permitidas)).toBe(esperado);
    });
  });

  // Quem ja usava o produto ficou no modelo ODONTOLOGIA (Lote 7): o bot dele
  // continua dizendo exatamente o que dizia.
  describe('padrao odontologico igual aos textos que estavam no codigo', () => {
    const p = roteiroPadrao('ODONTOLOGIA');

    it.each([
      [
        textoDoBot(p, 'saudacao', { empresa: 'Clínica Sorriso' }),
        'Olá! Aqui é o atendimento da Clínica Sorriso. Vou fazer duas perguntas rápidas para já encaminhar você ao atendente certo.',
      ],
      [
        textoDoBot(p, 'perguntaIdade', { nome: 'Ana' }),
        'Obrigado, Ana! Qual a sua idade?',
      ],
      [textoDoBot(p, 'perguntaIdade'), 'Qual a sua idade?'],
      [
        textoDoBot(p, 'perguntaServico', { nome: 'Ana' }),
        'Ana, qual desses serviços você procura?',
      ],
      [textoDoBot(p, 'perguntaServico'), 'qual desses serviços você procura?'],
      [
        textoDoBot(p, 'idadeInvalida'),
        'Não consegui entender a idade. Pode responder apenas com o número? (entre 1 e 120)',
      ],
      [
        textoDoBot(p, 'servicoInvalido'),
        'Não consegui identificar o serviço. Toque em "Ver serviços" e escolha uma opção, ou escreva só o nome dele (por exemplo: implante).',
      ],
      [
        textoDoBot(p, 'handoff', { nome: 'Ana' }),
        'Pronto, Ana! Já registrei suas informações e estou transferindo você para um atendente da nossa equipe. É só aguardar aqui neste chat.',
      ],
      [
        textoDoBot(p, 'handoff'),
        'Pronto! Já registrei suas informações e estou transferindo você para um atendente da nossa equipe. É só aguardar aqui neste chat.',
      ],
      [
        textoDoBot(p, 'handoffForaDeHorario', {
          nome: 'Ana',
          empresa: 'Sorriso',
          retorno: 'amanhã às 08:00',
        }),
        'Pronto, Ana! Sua mensagem ficou registrada. O atendimento da Sorriso está fechado agora e volta amanhã às 08:00: nossa equipe responde aqui mesmo assim que abrir, sem você precisar escrever de novo.',
      ],
      [
        textoDoBot(p, 'handoffForaDeHorario', { empresa: 'Sorriso' }),
        'Pronto! Sua mensagem ficou registrada. O atendimento da Sorriso está fechado agora: nossa equipe responde aqui mesmo assim que abrir, sem você precisar escrever de novo.',
      ],
      [
        textoDoBot(p, 'retornoAoAtendente', { atendente: 'Ana' }),
        'Oi de novo! Sua mensagem já foi para Ana, que te atendeu da última vez. É só aguardar por aqui.',
      ],
    ])('%s', (obtido, esperado) => {
      expect(obtido).toBe(esperado);
    });

    it('o rotulo editado aparece no aviso de servico nao entendido', () => {
      expect(
        textoDoBot({ ...p, rotuloLista: 'Escolher' }, 'servicoInvalido'),
      ).toContain('Toque em "Escolher"');
    });
  });

  describe('validarRoteiro', () => {
    it('o padrao passa sem problema', () => {
      expect(validarRoteiro(ROTEIRO_PADRAO)).toEqual({
        roteiro: ROTEIRO_PADRAO,
        problemas: [],
      });
    });

    it('o que nao veio fica com o padrao, e os espacos das pontas saem', () => {
      const { roteiro, problemas } = validarRoteiro({
        textos: { perguntaNome: '  Qual o seu nome?  ' },
      });

      expect(problemas).toEqual([]);
      expect(roteiro.textos.perguntaNome).toBe('Qual o seu nome?');
      expect(roteiro.textos.saudacao).toBe(ROTEIRO_PADRAO.textos.saudacao);
      expect(roteiro.servicos).toEqual(ROTEIRO_PADRAO.servicos);
    });

    it.each([
      [
        { textos: { consentimento: 'Aceita?' } },
        'textos.consentimento',
        'Este texto não é editável',
      ],
      [
        { textos: { perguntaNome: '   ' } },
        'textos.perguntaNome',
        'Não pode ficar vazio',
      ],
      [
        { textos: { perguntaNome: 'x'.repeat(301) } },
        'textos.perguntaNome',
        'Passou do limite de 300 caracteres (tem 301)',
      ],
      [
        { textos: { perguntaNome: 'Oi {nome}' } },
        'textos.perguntaNome',
        '{nome} não existe neste texto, que não usa variáveis',
      ],
      [{ rotuloLista: '' }, 'rotuloLista', 'Não pode ficar vazio'],
      [
        { rotuloLista: 'x'.repeat(21) },
        'rotuloLista',
        'O WhatsApp aceita até 20 caracteres no botão',
      ],
      [
        { servicos: [] },
        'servicos',
        'A lista precisa de pelo menos um serviço',
      ],
      [
        {
          servicos: Array.from({ length: 11 }, (_, i) => ({
            titulo: `Serviço ${i}`,
          })),
        },
        'servicos',
        'O WhatsApp mostra no máximo 10 opções numa lista',
      ],
      [{ servicos: [{ titulo: '' }] }, 'servicos.0.titulo', 'Falta o nome'],
      [
        { servicos: [{ titulo: 'Harmonização orofacial completa' }] },
        'servicos.0.titulo',
        'O WhatsApp corta depois de 24 caracteres (tem 31)',
      ],
      [
        { servicos: [{ titulo: 'Implante', descricao: 'x'.repeat(73) }] },
        'servicos.0.descricao',
        'O WhatsApp aceita até 72 caracteres na descrição',
      ],
      [
        { servicos: [{ titulo: 'Implante' }, { titulo: ' IMPLANTE ' }] },
        'servicos.1.titulo',
        'Mesmo nome do serviço 1',
      ],
    ])('%j', (entrada, campo, mensagem) => {
      expect(validarRoteiro(entrada).problemas).toContainEqual({
        campo,
        mensagem,
      });
    });

    it('mantem o id de quem ja existia e gera para o servico novo, sem repetir', () => {
      const { roteiro, problemas } = validarRoteiro({
        servicos: [
          { id: 'trat_implante', titulo: 'Implante dentário' },
          { titulo: 'Harmonização' },
          { id: 'trat_implante', titulo: 'Outro implante' },
          { id: 'ID INVALIDO', titulo: 'Clareamento' },
        ],
      });

      expect(problemas).toEqual([]);
      expect(roteiro.servicos.map((s) => s.id)).toEqual([
        'trat_implante',
        'trat_harmonizacao',
        'trat_outro_implante',
        'trat_clareamento',
      ]);
    });

    it('recusa saudacao que, com nome de clinica longo, estoura o balao do consentimento', () => {
      // Cabe nos 400 do proprio campo, mas {empresa} cresce ate 120 a cada vez.
      const saudacao = 'Bem-vindo à {empresa}! '.repeat(16).trim();
      expect(saudacao.length).toBeLessThanOrEqual(400);

      expect(validarRoteiro({ textos: { saudacao } }).problemas).toContainEqual(
        expect.objectContaining({ campo: 'textos.saudacao' }),
      );
    });

    it('no pior caso aceito, saudacao + consentimento e saudacao + pergunta cabem num balao', () => {
      // Maior saudacao que passa na validacao, com {empresa} uma vez.
      const saudacao = `Olá, {empresa}! ${'a'.repeat(380)}`;
      const perguntaServico = `[{nome}, ]${'b'.repeat(290)}`;
      const { problemas, roteiro } = validarRoteiro({
        textos: { saudacao, perguntaServico },
      });
      expect(problemas).toEqual([]);

      const clinica = 'C'.repeat(120);
      const nome = 'N'.repeat(80);
      const abertura = textoDoBot(roteiro, 'saudacao', { empresa: clinica });

      expect(
        `${abertura}\n\n${Textos.consentimento(clinica)}`.length,
      ).toBeLessThanOrEqual(CORPO_INTERATIVO_MAXIMO);
      expect(
        `${abertura}\n\n${textoDoBot(roteiro, 'perguntaServico', { nome })}`
          .length,
      ).toBeLessThanOrEqual(CORPO_INTERATIVO_MAXIMO);
    });
  });

  describe('pergunta da idade (Lote 7)', () => {
    it('empresa nova nao pergunta a idade; quem ja usava continua perguntando', () => {
      expect(roteiroPadrao('GERAL').perguntarIdade).toBe(false);
      expect(roteiroPadrao('ODONTOLOGIA').perguntarIdade).toBe(true);
    });

    it('salvar liga ou desliga; sem o campo, vale o do modelo', () => {
      expect(
        validarRoteiro({ perguntarIdade: true }).roteiro.perguntarIdade,
      ).toBe(true);
      expect(validarRoteiro({}).roteiro.perguntarIdade).toBe(false);
      expect(
        validarRoteiro({}, 'ODONTOLOGIA').roteiro.perguntarIdade,
      ).toBe(true);
    });

    it('recusa valor que nao e sim ou nao', () => {
      expect(validarRoteiro({ perguntarIdade: 'sim' }).problemas).toEqual([
        { campo: 'perguntarIdade', mensagem: 'Formato inválido' },
      ]);
    });

    it('versao gravada antes do Lote 7 segue o modelo da empresa', () => {
      const antiga = { rotuloLista: 'Ver serviços' };

      expect(roteiroGuardado(antiga, 'ODONTOLOGIA').perguntarIdade).toBe(true);
      expect(roteiroGuardado(antiga, 'GERAL').perguntarIdade).toBe(false);
      expect(
        roteiroGuardado({ perguntarIdade: false }, 'ODONTOLOGIA')
          .perguntarIdade,
      ).toBe(false);
    });
  });

  describe('roteiroGuardado', () => {
    it('sem nada gravado, e o padrao', () => {
      expect(roteiroGuardado(null)).toEqual(ROTEIRO_PADRAO);
    });

    it('texto que o codigo nao conhece mais e ignorado; texto novo vem do padrao', () => {
      const guardado = roteiroGuardado({
        textos: { saudacao: 'Oi da {clinica}', textoQueSumiu: 'x' },
        servicos: ROTEIRO_PADRAO.servicos,
        rotuloLista: 'Escolher',
      });

      // {clinica} e o nome antigo da variavel (antes do Lote 7).
      expect(guardado.textos.saudacao).toBe('Oi da {empresa}');
      expect(guardado.textos.handoff).toBe(ROTEIRO_PADRAO.textos.handoff);
      expect(guardado.textos).not.toHaveProperty('textoQueSumiu');
      expect(guardado.rotuloLista).toBe('Escolher');
    });

    it('parte que nao passa mais na conferencia volta ao padrao em vez de derrubar o bot', () => {
      const guardado = roteiroGuardado({
        textos: { perguntaNome: 'Oi {variavelRemovida}' },
        servicos: [],
        rotuloLista: 'x'.repeat(30),
      });

      expect(guardado).toEqual(ROTEIRO_PADRAO);
    });
  });

  describe('mudancas', () => {
    it('diz o que mudou em palavras de quem edita', () => {
      const depois = {
        ...ROTEIRO_PADRAO,
        textos: { ...ROTEIRO_PADRAO.textos, saudacao: 'Oi' },
        servicos: ROTEIRO_PADRAO.servicos.slice(1),
        rotuloLista: 'Escolher',
      };

      expect(mudancas(ROTEIRO_PADRAO, depois)).toEqual([
        'Saudação',
        'Lista de serviços',
        'Botão da lista',
      ]);
      expect(mudancas(ROTEIRO_PADRAO, ROTEIRO_PADRAO)).toEqual([]);
    });

    it('conta quando a pergunta da idade foi ligada ou desligada (Lote 7)', () => {
      const ligada = { ...ROTEIRO_PADRAO, perguntarIdade: true };

      expect(mudancas(ROTEIRO_PADRAO, ligada)).toEqual([
        'Pergunta da idade ligada',
      ]);
      expect(mudancas(ligada, ROTEIRO_PADRAO)).toEqual([
        'Pergunta da idade desligada',
      ]);
    });
  });
});
