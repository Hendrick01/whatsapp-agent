import { normalizar } from '../atendimento/escolha-digitada';
import {
  IDADE_MAXIMA,
  IDADE_MINIMA,
  ROTULO_LISTA_GERAL,
  ROTULO_LISTA_ODONTOLOGIA,
  SERVICOS_GERAIS,
  SERVICOS_ODONTOLOGIA,
  Textos,
} from '../atendimento/triagem.mensagens';

/**
 * Roteiro do bot editavel por clinica (Lote 3, item 21 do comparativo com o
 * guia): os textos da triagem, a lista de servicos e o rotulo do botao da
 * lista. A Fase 6 deixou isso fixo no codigo "ate a versao SaaS".
 *
 * Os textos sao modelos com variaveis entre chaves (`{nome}`) e trechos
 * opcionais entre colchetes: `[Obrigado, {nome}! ]Qual a sua idade?` some com
 * o agradecimento quando o paciente ainda nao disse o nome. Isso substitui os
 * `nome ? ... : ...` que os textos tinham no codigo.
 *
 * O consentimento (ETP15) nao entra aqui de proposito: ele e a prova do aceite
 * informado, e mudar o que o paciente aceitou e decisao juridica, nao de
 * recepcao. Fica no codigo, versionado com ele.
 *
 * Desde o Lote 7 o padrao depende do modelo da empresa: quem ja usava o
 * produto quando ele era so de clinica odontologica ficou com aquele roteiro
 * (servicos de dentista, "duas perguntas"); empresa nova comeca no geral.
 */

/** Espelha o enum `ModeloDoRoteiro` do banco. */
export type ModeloDoRoteiro = 'GERAL' | 'ODONTOLOGIA';

export type VariavelDoTexto =
  | 'empresa'
  | 'nome'
  | 'atendente'
  | 'retorno'
  | 'rotuloLista'
  | 'idadeMinima'
  | 'idadeMaxima'
  | 'unidade'
  | 'endereco'
  | 'km';

export interface DefinicaoDeTexto {
  rotulo: string;
  /** Quando o texto sai, para quem edita saber o que esta mudando. */
  quando: string;
  padrao: string;
  variaveis: readonly VariavelDoTexto[];
  /** Tamanho maximo do modelo, antes de trocar as variaveis. */
  maximo: number;
}

/**
 * Tetos pensados para o pior caso caber num balao com botoes ou lista (1024
 * caracteres na Cloud API): saudacao + pergunta, com nome de clinica de 120 e
 * nome de paciente de 80. O teste confere a conta.
 */
const SAUDACAO_MAXIMA = 400;
const PERGUNTA_MAXIMA = 300;
const AVISO_MAXIMO = 600;

export const TEXTOS_EDITAVEIS = {
  saudacao: {
    rotulo: 'Saudação',
    quando:
      'Abre a conversa, no mesmo balão do pedido de consentimento ou da primeira pergunta.',
    padrao:
      'Olá! Aqui é o atendimento da {empresa}. Vou fazer umas perguntas rápidas para já encaminhar você ao atendente certo.',
    variaveis: ['empresa'],
    maximo: SAUDACAO_MAXIMA,
  },
  perguntaNome: {
    rotulo: 'Pergunta do nome',
    quando: 'Depois do consentimento, quando ainda não sabemos o nome.',
    padrao: 'Como você prefere ser chamado(a)?',
    variaveis: [],
    maximo: PERGUNTA_MAXIMA,
  },
  perguntaIdade: {
    rotulo: 'Pergunta da idade',
    quando: 'Depois do nome, quando a pergunta da idade está ligada.',
    padrao: '[Obrigado, {nome}! ]Qual a sua idade?',
    variaveis: ['nome'],
    maximo: PERGUNTA_MAXIMA,
  },
  perguntaServico: {
    rotulo: 'Pergunta do serviço',
    quando: 'Vai junto com o botão que abre a lista de serviços.',
    padrao: '[{nome}, ]como podemos ajudar? Escolha uma das opções.',
    variaveis: ['nome'],
    maximo: PERGUNTA_MAXIMA,
  },
  nomeInvalido: {
    rotulo: 'Nome não entendido',
    quando: 'Quando a resposta não parece um nome.',
    padrao:
      'Não entendi o nome. Pode escrever apenas como prefere ser chamado(a)?',
    variaveis: [],
    maximo: AVISO_MAXIMO,
  },
  idadeInvalida: {
    rotulo: 'Idade não entendida',
    quando: 'Quando a resposta não é uma idade.',
    padrao:
      'Não consegui entender a idade. Pode responder apenas com o número? (entre {idadeMinima} e {idadeMaxima})',
    variaveis: ['idadeMinima', 'idadeMaxima'],
    maximo: AVISO_MAXIMO,
  },
  servicoInvalido: {
    rotulo: 'Serviço não entendido',
    quando:
      'Quando o cliente escreve algo que não casa com nenhum serviço; a lista vai de novo logo depois.',
    padrao:
      'Não consegui identificar a opção. Toque em "{rotuloLista}" e escolha uma, ou escreva só o nome dela.',
    variaveis: ['rotuloLista'],
    maximo: AVISO_MAXIMO,
  },
  perguntaUnidade: {
    rotulo: 'Pergunta da unidade',
    quando:
      'Só em empresa com duas ou mais unidades ativas, depois do serviço, e quando a conversa ainda não tem unidade (link da unidade ou atendimento anterior). Vai junto com o botão "Ver unidades".',
    padrao:
      '[{nome}, ]em qual unidade você prefere ser atendido(a)? Toque em "Ver unidades" ou, se preferir, mande sua localização que eu indico a mais perto.',
    variaveis: ['nome'],
    maximo: PERGUNTA_MAXIMA,
  },
  unidadeInvalida: {
    rotulo: 'Unidade não entendida',
    quando:
      'Quando a resposta não casa com nenhuma unidade; a lista vai de novo logo depois.',
    padrao:
      'Não consegui identificar a unidade. Toque em "Ver unidades" e escolha uma, escreva o nome dela ou mande sua localização.',
    variaveis: [],
    maximo: AVISO_MAXIMO,
  },
  unidadePelaLocalizacao: {
    rotulo: 'Unidade pela localização',
    quando:
      'Quando o cliente manda a localização: a unidade mais perto em linha reta, no mesmo balão da passagem para a equipe. O trecho entre colchetes some quando a unidade não tem endereço.',
    padrao:
      'A unidade mais perto de você é a {unidade}[ ({endereco})], a uns {km} km.',
    variaveis: ['unidade', 'endereco', 'km'],
    maximo: AVISO_MAXIMO,
  },
  handoff: {
    rotulo: 'Passagem para a equipe',
    quando: 'Fim da triagem: a conversa entra na fila.',
    padrao:
      'Pronto[, {nome}]! Já registrei suas informações e estou transferindo você para um atendente da nossa equipe. É só aguardar aqui neste chat.',
    variaveis: ['nome'],
    maximo: AVISO_MAXIMO,
  },
  handoffSemTriagem: {
    rotulo: 'Passagem sem triagem',
    quando:
      'Quando o cliente não usa a lista depois de três tentativas: melhor uma pessoa do que repetir a pergunta.',
    padrao:
      'Sem problema — vou te passar para um atendente da nossa equipe agora. É só aguardar aqui neste chat.',
    variaveis: [],
    maximo: AVISO_MAXIMO,
  },
  handoffForaDeHorario: {
    rotulo: 'Passagem fora do horário',
    quando:
      'Fim da triagem fora do expediente, ou cliente da casa que escreve com a empresa fechada: a conversa fica na fila para a abertura. {retorno} é a próxima abertura, como "amanhã às 08:00"; o trecho entre colchetes some quando o horário não permite calcular.',
    padrao:
      'Pronto[, {nome}]! Sua mensagem ficou registrada. O atendimento da {empresa} está fechado agora[ e volta {retorno}]: nossa equipe responde aqui mesmo assim que abrir, sem você precisar escrever de novo.',
    variaveis: ['nome', 'empresa', 'retorno'],
    maximo: AVISO_MAXIMO,
  },
  retornoAoAtendente: {
    rotulo: 'Cliente que volta',
    quando:
      'Quando o cliente volta e a conversa é sugerida a quem o atendeu (chave "Cliente que volta").',
    padrao:
      'Oi de novo! Sua mensagem já foi para {atendente}, que te atendeu da última vez. É só aguardar por aqui.',
    variaveis: ['atendente'],
    maximo: AVISO_MAXIMO,
  },
} as const satisfies Record<string, DefinicaoDeTexto>;

export type ChaveDeTexto = keyof typeof TEXTOS_EDITAVEIS;

export const CHAVES_DE_TEXTO = Object.keys(TEXTOS_EDITAVEIS) as ChaveDeTexto[];

/** Limites da Cloud API para listas (armadilha 19 do guia). */
export const LIMITES_DO_ROTEIRO = {
  servicosMaximos: 10,
  tituloMaximo: 24,
  descricaoMaxima: 72,
  rotuloListaMaximo: 20,
} as const;

export interface ServicoDoRoteiro {
  /** Volta no toque da lista; estavel entre versoes para o toque antigo valer. */
  id: string;
  titulo: string;
  descricao?: string;
}

export interface RoteiroDoBot {
  textos: Record<ChaveDeTexto, string>;
  servicos: ServicoDoRoteiro[];
  rotuloLista: string;
  /**
   * Lote 7: empresa nova nao pergunta a idade (nem todo ramo precisa dela);
   * quem ja usava continua perguntando.
   */
  perguntarIdade: boolean;
}

export interface ProblemaDoRoteiro {
  /** `textos.saudacao`, `servicos.2.titulo`, `rotuloLista`. */
  campo: string;
  mensagem: string;
}

/**
 * Textos de quem ja usava o produto antes do Lote 7, exatamente como eram. So
 * o que difere do padrao geral.
 */
const TEXTOS_ODONTOLOGIA: Partial<Record<ChaveDeTexto, string>> = {
  saudacao:
    'Olá! Aqui é o atendimento da {empresa}. Vou fazer duas perguntas rápidas para já encaminhar você ao atendente certo.',
  perguntaServico: '[{nome}, ]qual desses serviços você procura?',
  servicoInvalido:
    'Não consegui identificar o serviço. Toque em "{rotuloLista}" e escolha uma opção, ou escreva só o nome dele (por exemplo: implante).',
};

const TEXTOS_GERAIS = Object.fromEntries(
  CHAVES_DE_TEXTO.map((chave) => [chave, TEXTOS_EDITAVEIS[chave].padrao]),
) as Record<ChaveDeTexto, string>;

function comoServicos(
  lista: readonly { id: string; titulo: string; descricao?: string }[],
): ServicoDoRoteiro[] {
  return lista.map(({ id, titulo, descricao }) => ({
    id,
    titulo,
    ...(descricao ? { descricao } : {}),
  }));
}

/** Roteiro de partida de cada modelo (Lote 7). */
export const ROTEIROS_PADRAO: Record<ModeloDoRoteiro, RoteiroDoBot> = {
  GERAL: {
    textos: TEXTOS_GERAIS,
    servicos: comoServicos(SERVICOS_GERAIS),
    rotuloLista: ROTULO_LISTA_GERAL,
    perguntarIdade: false,
  },
  ODONTOLOGIA: {
    textos: { ...TEXTOS_GERAIS, ...TEXTOS_ODONTOLOGIA },
    servicos: comoServicos(SERVICOS_ODONTOLOGIA),
    rotuloLista: ROTULO_LISTA_ODONTOLOGIA,
    perguntarIdade: true,
  },
};

/** Empresa nova comeca no geral. */
export const ROTEIRO_PADRAO: RoteiroDoBot = ROTEIROS_PADRAO.GERAL;

export function roteiroPadrao(modelo: ModeloDoRoteiro): RoteiroDoBot {
  return ROTEIROS_PADRAO[modelo] ?? ROTEIRO_PADRAO;
}

/** Corpo de mensagem com botoes ou lista na Cloud API. */
export const CORPO_INTERATIVO_MAXIMO = 1024;

/**
 * Valores mais longos que o sistema aceita: nome da clinica (120, no card
 * Clinica), nome do paciente (80, na triagem), primeiro nome do atendente e a
 * frase do retorno. E com eles que se confere se os baloes cabem.
 */
const PIOR_CASO: Record<VariavelDoTexto, string> = {
  empresa: 'C'.repeat(120),
  nome: 'N'.repeat(80),
  atendente: 'A'.repeat(40),
  retorno: 'R'.repeat(40),
  rotuloLista: 'L'.repeat(20),
  idadeMinima: String(IDADE_MINIMA),
  idadeMaxima: String(IDADE_MAXIMA),
  unidade: 'U'.repeat(24),
  endereco: 'E'.repeat(72),
  km: '9999',
};

const VARIAVEL = /\{([A-Za-z]+)\}/g;

/**
 * Ate o Lote 7 a variavel com o nome da empresa se chamava `{clinica}`. Versao
 * guardada com ela continua valendo: na leitura e na validacao vira `{empresa}`,
 * e o bot diz o mesmo de antes.
 */
function comNomesAtuais(texto: string): string {
  return texto.replace(/\{clinica\}/g, '{empresa}');
}
const OPCIONAL = /\[([^\]]*)\]/g;
const ID_DE_SERVICO = /^[a-z0-9_]{1,64}$/;

/** O que ha de errado com um modelo, ou `null`. */
export function problemaNoModelo(
  modelo: string,
  permitidas: readonly string[],
): string | null {
  let aberto = false;

  for (const caractere of modelo) {
    if (caractere === '[') {
      if (aberto) return 'Colchete dentro de colchete não vale';
      aberto = true;
    } else if (caractere === ']') {
      if (!aberto) return 'Tem um "]" sem o "[" antes';
      aberto = false;
    }
  }

  if (aberto) return 'Tem um "[" sem o "]" depois';

  for (const [, nome] of modelo.matchAll(VARIAVEL)) {
    if (!permitidas.includes(nome)) {
      const usaveis = permitidas.map((variavel) => `{${variavel}}`).join(', ');

      return usaveis
        ? `{${nome}} não existe neste texto; use ${usaveis}`
        : `{${nome}} não existe neste texto, que não usa variáveis`;
    }
  }

  if (/[{}]/.test(modelo.replace(VARIAVEL, ''))) {
    return 'Tem uma chave solta; variáveis se escrevem assim: {nome}';
  }

  return null;
}

/**
 * Troca as variaveis. Trecho entre colchetes so fica quando todas as
 * variaveis dele tem valor; sem variavel dentro, fica sempre.
 */
export function renderizar(
  modelo: string,
  valores: Partial<Record<VariavelDoTexto, string | undefined>>,
): string {
  const valor = (nome: string): string =>
    (valores[nome as VariavelDoTexto] ?? '').trim();

  const comOpcionais = modelo.replace(OPCIONAL, (_, trecho: string) =>
    [...trecho.matchAll(VARIAVEL)].every(([, nome]) => valor(nome) !== '')
      ? trecho
      : '',
  );

  return comOpcionais
    .replace(VARIAVEL, (_, nome: string) => valor(nome))
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** Texto pronto para sair, com as variaveis fixas ja preenchidas. */
export function textoDoBot(
  roteiro: RoteiroDoBot,
  chave: ChaveDeTexto,
  valores: Partial<Record<VariavelDoTexto, string | undefined>> = {},
): string {
  return renderizar(comNomesAtuais(roteiro.textos[chave]), {
    rotuloLista: roteiro.rotuloLista,
    idadeMinima: String(IDADE_MINIMA),
    idadeMaxima: String(IDADE_MAXIMA),
    ...valores,
  });
}

function idDoTitulo(titulo: string, usados: Set<string>): string {
  const base = `trat_${normalizar(titulo).replace(/ /g, '_')}`.slice(0, 60);
  let id = base;

  for (let n = 2; usados.has(id); n += 1) {
    id = `${base}_${n}`;
  }

  return id;
}

function comoTexto(valor: unknown): string | undefined {
  return typeof valor === 'string' ? valor : undefined;
}

/**
 * Confere o que veio do painel. Devolve o roteiro arrumado (espacos cortados,
 * ids gerados) e a lista de problemas; so grava quem nao tiver nenhum.
 * Texto que nao veio fica com o padrao.
 */
export function validarRoteiro(
  entrada: unknown,
  modelo: ModeloDoRoteiro = 'GERAL',
): {
  roteiro: RoteiroDoBot;
  problemas: ProblemaDoRoteiro[];
} {
  const problemas: ProblemaDoRoteiro[] = [];
  const padrao = roteiroPadrao(modelo);
  const bruto = (entrada ?? {}) as Record<string, unknown>;
  const textosBrutos = (bruto.textos ?? {}) as Record<string, unknown>;

  if (typeof textosBrutos !== 'object' || Array.isArray(textosBrutos)) {
    problemas.push({ campo: 'textos', mensagem: 'Formato inválido' });
  }

  const textos = { ...padrao.textos };

  for (const chave of Object.keys(textosBrutos)) {
    if (!(chave in TEXTOS_EDITAVEIS)) {
      problemas.push({
        campo: `textos.${chave}`,
        mensagem: 'Este texto não é editável',
      });
      continue;
    }

    const definicao = TEXTOS_EDITAVEIS[chave as ChaveDeTexto];
    const lido = comoTexto(textosBrutos[chave])?.trim();
    const texto = lido === undefined ? undefined : comNomesAtuais(lido);
    const campo = `textos.${chave}`;

    if (!texto) {
      problemas.push({ campo, mensagem: 'Não pode ficar vazio' });
      continue;
    }

    if (texto.length > definicao.maximo) {
      problemas.push({
        campo,
        mensagem: `Passou do limite de ${definicao.maximo} caracteres (tem ${texto.length})`,
      });
      continue;
    }

    const problema = problemaNoModelo(texto, definicao.variaveis);

    if (problema) {
      problemas.push({ campo, mensagem: problema });
      continue;
    }

    textos[chave as ChaveDeTexto] = texto;
  }

  const rotuloLista =
    bruto.rotuloLista === undefined
      ? padrao.rotuloLista
      : (comoTexto(bruto.rotuloLista)?.trim() ?? '');

  if (!rotuloLista) {
    problemas.push({ campo: 'rotuloLista', mensagem: 'Não pode ficar vazio' });
  } else if (rotuloLista.length > LIMITES_DO_ROTEIRO.rotuloListaMaximo) {
    problemas.push({
      campo: 'rotuloLista',
      mensagem: `O WhatsApp aceita até ${LIMITES_DO_ROTEIRO.rotuloListaMaximo} caracteres no botão`,
    });
  }

  const servicos =
    bruto.servicos === undefined
      ? padrao.servicos
      : validarServicos(bruto.servicos, problemas);

  problemas.push(...problemasDosBaloes(textos));

  let perguntarIdade = padrao.perguntarIdade;

  if (typeof bruto.perguntarIdade === 'boolean') {
    perguntarIdade = bruto.perguntarIdade;
  } else if (bruto.perguntarIdade !== undefined) {
    problemas.push({ campo: 'perguntarIdade', mensagem: 'Formato inválido' });
  }

  return {
    roteiro: { textos, servicos, rotuloLista, perguntarIdade },
    problemas,
  };
}

/**
 * Os baloes que juntam dois textos (Lote 2, item 13) e vao com botoes ou
 * lista precisam caber em 1024 caracteres mesmo no pior caso. Cada texto
 * cabendo no proprio limite nao garante isso: `{empresa}` repetido cresce
 * 120 caracteres a cada vez.
 */
function problemasDosBaloes(
  textos: Record<ChaveDeTexto, string>,
): ProblemaDoRoteiro[] {
  const saudacao = renderizar(textos.saudacao, PIOR_CASO);
  const pergunta = renderizar(textos.perguntaServico, PIOR_CASO);
  const consentimento = Textos.consentimento(PIOR_CASO.empresa);
  const problemas: ProblemaDoRoteiro[] = [];

  if (`${saudacao}\n\n${consentimento}`.length > CORPO_INTERATIVO_MAXIMO) {
    problemas.push({
      campo: 'textos.saudacao',
      mensagem:
        'Com um nome de empresa longo, a saudação e o pedido de consentimento passam de 1024 caracteres no mesmo balão; encurte a saudação ou use {empresa} menos vezes',
    });
  }

  if (`${saudacao}\n\n${pergunta}`.length > CORPO_INTERATIVO_MAXIMO) {
    problemas.push({
      campo: 'textos.perguntaServico',
      mensagem:
        'Com nomes longos, a saudação e a pergunta do serviço passam de 1024 caracteres no mesmo balão; encurte uma das duas',
    });
  }

  return problemas;
}

function validarServicos(
  bruto: unknown,
  problemas: ProblemaDoRoteiro[],
): ServicoDoRoteiro[] {
  const { servicosMaximos, tituloMaximo, descricaoMaxima } = LIMITES_DO_ROTEIRO;

  if (!Array.isArray(bruto) || bruto.length === 0) {
    problemas.push({
      campo: 'servicos',
      mensagem: 'A lista precisa de pelo menos um serviço',
    });
    return [];
  }

  if (bruto.length > servicosMaximos) {
    problemas.push({
      campo: 'servicos',
      mensagem: `O WhatsApp mostra no máximo ${servicosMaximos} opções numa lista`,
    });
  }

  const usados = new Set<string>();
  const titulos = new Map<string, number>();
  const servicos: ServicoDoRoteiro[] = [];

  bruto.slice(0, servicosMaximos).forEach((item: unknown, indice) => {
    const linha = (item ?? {}) as Record<string, unknown>;
    const titulo = comoTexto(linha.titulo)?.replace(/\s+/g, ' ').trim() ?? '';
    const descricao = comoTexto(linha.descricao)?.replace(/\s+/g, ' ').trim();
    const campo = `servicos.${indice}`;

    if (!titulo) {
      problemas.push({ campo: `${campo}.titulo`, mensagem: 'Falta o nome' });
      return;
    }

    if (titulo.length > tituloMaximo) {
      problemas.push({
        campo: `${campo}.titulo`,
        mensagem: `O WhatsApp corta depois de ${tituloMaximo} caracteres (tem ${titulo.length})`,
      });
    }

    if (descricao && descricao.length > descricaoMaxima) {
      problemas.push({
        campo: `${campo}.descricao`,
        mensagem: `O WhatsApp aceita até ${descricaoMaxima} caracteres na descrição`,
      });
    }

    // Dois nomes iguais quebrariam a escolha digitada (Lote 2): "implante"
    // casaria com os dois e o bot nao saberia qual.
    const chave = normalizar(titulo);
    const repetido = titulos.get(chave);

    if (repetido !== undefined) {
      problemas.push({
        campo: `${campo}.titulo`,
        mensagem: `Mesmo nome do serviço ${repetido + 1}`,
      });
    }

    titulos.set(chave, indice);

    const idPedido = comoTexto(linha.id);
    const id =
      idPedido && ID_DE_SERVICO.test(idPedido) && !usados.has(idPedido)
        ? idPedido
        : idDoTitulo(titulo, usados);

    usados.add(id);
    servicos.push({ id, titulo, ...(descricao ? { descricao } : {}) });
  });

  return servicos;
}

/**
 * Le o que esta gravado. Gravado sempre passou pela validacao, mas o codigo
 * muda: texto que deixou de existir e ignorado, texto novo vem do padrao, e
 * parte que nao passa mais na conferencia volta ao padrao em vez de derrubar o
 * bot.
 */
export function roteiroGuardado(
  valor: unknown,
  modelo: ModeloDoRoteiro = 'GERAL',
): RoteiroDoBot {
  const padrao = roteiroPadrao(modelo);
  const bruto = (valor ?? {}) as Record<string, unknown>;
  const textosBrutos = (bruto.textos ?? {}) as Record<string, unknown>;
  const textos = { ...padrao.textos };

  for (const chave of CHAVES_DE_TEXTO) {
    const lido = comoTexto(textosBrutos[chave]);
    const texto = lido === undefined ? undefined : comNomesAtuais(lido);

    if (
      texto &&
      problemaNoModelo(texto, TEXTOS_EDITAVEIS[chave].variaveis) === null
    ) {
      textos[chave] = texto;
    }
  }

  const servicosConferidos: ProblemaDoRoteiro[] = [];
  const servicos = validarServicos(bruto.servicos, servicosConferidos);
  const rotulo = comoTexto(bruto.rotuloLista);

  return {
    textos,
    servicos:
      servicosConferidos.length === 0 ? servicos : padrao.servicos,
    rotuloLista:
      rotulo && rotulo.length <= LIMITES_DO_ROTEIRO.rotuloListaMaximo
        ? rotulo
        : padrao.rotuloLista,
    // Versao gravada antes do Lote 7 nao tem o campo: vale o do modelo.
    perguntarIdade:
      typeof bruto.perguntarIdade === 'boolean'
        ? bruto.perguntarIdade
        : padrao.perguntarIdade,
  };
}

/** O que mudou de uma versao para outra, em palavras de quem edita. */
export function mudancas(antes: RoteiroDoBot, depois: RoteiroDoBot): string[] {
  const lista: string[] = CHAVES_DE_TEXTO.filter(
    (chave) => antes.textos[chave] !== depois.textos[chave],
  ).map((chave) => TEXTOS_EDITAVEIS[chave].rotulo);

  if (JSON.stringify(antes.servicos) !== JSON.stringify(depois.servicos)) {
    lista.push('Lista de serviços');
  }

  if (antes.rotuloLista !== depois.rotuloLista) {
    lista.push('Botão da lista');
  }

  if (antes.perguntarIdade !== depois.perguntarIdade) {
    lista.push(
      depois.perguntarIdade
        ? 'Pergunta da idade ligada'
        : 'Pergunta da idade desligada',
    );
  }

  return lista;
}
