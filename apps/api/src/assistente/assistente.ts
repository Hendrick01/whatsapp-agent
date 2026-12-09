import { normalizar } from '../atendimento/escolha-digitada';
import {
  blocoDeConhecimento,
  escolherConhecimentos,
  ItemDeConhecimento,
} from './conhecimento';
import { blocoDeEnsinamentos } from './ensinamento';

/**
 * Assistente de IA em três degraus (Lote 3, item 18 do comparativo com o guia
 * de plataforma de atendimento).
 *
 *   - **Sombra**: o modelo escreve o que responderia, numa nota que só a
 *     equipe vê. Nada sai para o paciente; a sugestão fica guardada para
 *     comparar com o que o atendente respondeu.
 *   - **Copiloto**: a mesma sugestão, com "Usar esta resposta". Quem envia
 *     continua sendo o atendente.
 *   - **Sozinha**: responde sozinha só quando a pergunta bate com um
 *     conhecimento marcado "pode responder sozinha" (Lote 6), uma por vez, e
 *     o texto vem desse conhecimento, nunca do modelo. O resto cai no
 *     copiloto.
 *
 * As travas estão aqui, no código, fora do modelo: assunto de saúde nunca sai
 * sozinho, mesmo que o modelo diga que não é; o conhecimento que o modelo
 * escolheu precisa ser também o primeiro pelas palavras do cliente, sem
 * empate; conversa que alguém assumiu é respondida pela pessoa.
 *
 * O contrato com o modelo é o de chat do OpenAI (POST com JSON), que servidores
 * próprios (vLLM, Ollama, llama.cpp) e serviços externos falam igual: trocar de
 * modelo é trocar a URL do ambiente.
 */

export const MODOS = ['DESLIGADO', 'SOMBRA', 'COPILOTO', 'SOZINHA'] as const;

export type ModoDoAssistente = (typeof MODOS)[number];

/**
 * Lote 6: a secretária nasce sem ramo. A empresa diz o que faz e o tom; o
 * resto ela aprende pelo que a equipe cadastra.
 */
export const TONS = {
  CORDIAL: 'cordial e direta',
  FORMAL: 'formal, tratando o cliente por senhor ou senhora',
  DESCONTRAIDO: 'descontraída e próxima, sem gíria',
} as const;

export type Tom = keyof typeof TONS;

export const NOMES_DOS_TONS = Object.keys(TONS) as Tom[];

export const RAMO_MAXIMO = 80;

export interface PerfilDaSecretaria {
  /** O que a empresa faz, nas palavras dela. Vazio: a secretária não supõe. */
  ramo: string;
  tom: Tom;
}

/**
 * O que a clínica confirma antes de ligar o assistente (aviso "Dado de saúde
 * e IA" do comparativo). Não substitui a revisão jurídica: registra quem disse
 * que ela foi feita.
 */
export const CONFIRMACOES = {
  avisoDePrivacidade:
    'O aviso de privacidade da empresa diz que um assistente automatizado lê a conversa.',
  contratoSemTreino:
    'O contrato com quem roda o modelo proíbe usar as conversas para treinar modelo.',
  transferencia:
    'Se o modelo roda fora do Brasil, a empresa tem base legal para a transferência dos dados.',
  revisaoJuridica:
    'Houve revisão jurídica antes de ligar o assistente para clientes.',
} as const;

export type Confirmacao = keyof typeof CONFIRMACOES;

export const NOMES_DAS_CONFIRMACOES = Object.keys(
  CONFIRMACOES,
) as Confirmacao[];

export interface ConfigDoAssistente {
  modo: ModoDoAssistente;
  perfil: PerfilDaSecretaria;
  /** Quem confirmou os itens de `CONFIRMACOES`, e quando. */
  confirmacao: { usuarioId: string; em: string } | null;
}

export const CONFIG_PADRAO: ConfigDoAssistente = {
  modo: 'DESLIGADO',
  perfil: { ramo: '', tom: 'CORDIAL' },
  confirmacao: null,
};

/** Quantas falas recentes o modelo vê. O resto da conversa não sai daqui. */
export const MENSAGENS_NO_CONTEXTO = 10;

/** Respostas sozinhas por conversa em 24 h: trava contra conversa em loop. */
export const SOZINHAS_POR_DIA = 3;

/** Pergunta longa raramente é um assunto só. */
export const PERGUNTA_SOZINHA_MAXIMA = 200;

/**
 * Nota mínima, pelas palavras do cliente, para o conhecimento sair sozinho:
 * a pergunta precisa bater no título ou numa palavra-chave dele, não só no
 * meio do texto.
 */
export const NOTA_PARA_SAIR_SOZINHA = 3;

const ehObjeto = (valor: unknown): valor is Record<string, unknown> =>
  !!valor && typeof valor === 'object' && !Array.isArray(valor);

const ehModo = (valor: unknown): valor is ModoDoAssistente =>
  typeof valor === 'string' && (MODOS as readonly string[]).includes(valor);

const ehTom = (valor: unknown): valor is Tom =>
  typeof valor === 'string' && (NOMES_DOS_TONS as string[]).includes(valor);

/**
 * Leitura tolerante do JSON da clínica: o que não serve fica no padrão. Os
 * fatos fixos do Lote 3 viraram conhecimentos na migração do Lote 6 e são
 * ignorados aqui.
 */
export function configGuardada(valor: unknown): ConfigDoAssistente {
  if (!ehObjeto(valor)) return structuredClone(CONFIG_PADRAO);

  const confirmacao =
    ehObjeto(valor.confirmacao) &&
    typeof valor.confirmacao.usuarioId === 'string' &&
    typeof valor.confirmacao.em === 'string'
      ? { usuarioId: valor.confirmacao.usuarioId, em: valor.confirmacao.em }
      : null;

  // Sem confirmação registrada, ligado não vale: volta a desligado.
  const modo = ehModo(valor.modo) && confirmacao ? valor.modo : 'DESLIGADO';

  const perfil = { ...CONFIG_PADRAO.perfil };

  if (ehObjeto(valor.perfil)) {
    if (typeof valor.perfil.ramo === 'string') perfil.ramo = valor.perfil.ramo;
    if (ehTom(valor.perfil.tom)) perfil.tom = valor.perfil.tom;
  }

  return { modo, perfil, confirmacao };
}

export interface AlteracaoDoAssistente {
  modo?: unknown;
  perfil?: unknown;
  confirmacoes?: unknown;
}

/**
 * Validação estrita da alteração do painel. Devolve o motivo, ou `null`.
 * Ligar pela primeira vez exige todos os itens de `CONFIRMACOES`.
 */
export function problemaNaAlteracao(
  alteracao: AlteracaoDoAssistente,
  atual: ConfigDoAssistente,
): string | null {
  if (alteracao.modo !== undefined && !ehModo(alteracao.modo)) {
    return `Modo desconhecido: use ${MODOS.join(', ')}`;
  }

  if (alteracao.perfil !== undefined) {
    const perfil = alteracao.perfil;

    if (!ehObjeto(perfil)) return 'Informe o perfil como um objeto';
    if (perfil.ramo !== undefined) {
      if (typeof perfil.ramo !== 'string') return 'Informe o ramo como texto';
      if (perfil.ramo.trim().length > RAMO_MAXIMO) {
        return `O ramo passou de ${RAMO_MAXIMO} caracteres`;
      }
    }
    if (perfil.tom !== undefined && !ehTom(perfil.tom)) {
      return `Tom desconhecido: use ${NOMES_DOS_TONS.join(', ')}`;
    }
  }

  if (alteracao.confirmacoes !== undefined) {
    if (
      !Array.isArray(alteracao.confirmacoes) ||
      alteracao.confirmacoes.some(
        (c) => !(NOMES_DAS_CONFIRMACOES as unknown[]).includes(c),
      )
    ) {
      return 'Confirmação desconhecida';
    }
  }

  const ligando = ehModo(alteracao.modo) && alteracao.modo !== 'DESLIGADO';
  const confirmou = NOMES_DAS_CONFIRMACOES.every((c) =>
    ((alteracao.confirmacoes as unknown[] | undefined) ?? []).includes(c),
  );

  if (ligando && !atual.confirmacao && !confirmou) {
    return 'Para ligar o assistente, confirme os quatro itens sobre privacidade e contrato';
  }

  return null;
}

// ---------------------------------------------------------------------------
// Travas do código
// ---------------------------------------------------------------------------

/**
 * Palavras de saúde: sintoma, dor, urgência, remédio. Com qualquer uma, nada
 * sai sozinho, diga o modelo o que disser. Lista de começos de palavra, sobre
 * o texto sem acento e em minúsculas.
 */
const SAUDE = [
  /\bdor(es)?\b/,
  /\bdoi\b/,
  /\bdoe(m|ndo)?\b/,
  /\bdolorid/,
  /\bsangr/,
  /\bincha/,
  /\bfebre/,
  /\bpus\b/,
  /\binfecc/,
  /\binflam/,
  /\burgen/,
  /\bemergen/,
  /\bsintoma/,
  /\bdiagnost/,
  /\bremedio/,
  /\bmedicament/,
  /\bantibiot/,
  /\banalges/,
  /\banestes/,
  /\balergi/,
  /\bgravid/,
  /\bgestant/,
  /\bmachuc/,
  /\bferid/,
  /\blatej/,
  /\babscess/,
  /\bquebr/,
  /\btrinc/,
  /\bti(rar|ro|ra) (os )?pontos\b/,
  /\bcirurgi/,
  /\bextra(cao|ir|i)\b/,
  /\bsensibilidade/,
  /\bdente mole\b/,
];

export function falaDeSaude(texto: string): boolean {
  const limpo = normalizar(texto);
  return SAUDE.some((termo) => termo.test(limpo));
}

/**
 * Minimização antes de sair daqui: e-mail e qualquer sequência longa de
 * dígitos (telefone, CPF, cartão) viram marcadores.
 */
export function minimizar(texto: string): string {
  return texto
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[e-mail]')
    .replace(/\+?\(?\d(?:[\s.()/-]*\d){7,}/g, '[número]');
}

// ---------------------------------------------------------------------------
// Contrato com o modelo
// ---------------------------------------------------------------------------

export interface FalaDaConversa {
  remetente: 'CLIENTE' | 'BOT' | 'ATENDENTE' | 'SISTEMA';
  tipo: string;
  texto: string | null;
  interna: boolean;
}

export interface MensagemDoChat {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

const MIDIA: Record<string, string> = {
  AUDIO: '[áudio]',
  IMAGEM: '[foto]',
  VIDEO: '[vídeo]',
  DOCUMENTO: '[documento]',
  STICKER: '[figurinha]',
  LOCALIZACAO: '[localização]',
  CONTATO: '[contato]',
};

/**
 * As últimas falas, como o modelo as vê: sem notas internas (nem a
 * transcrição de áudio, que é nota), sem nome nem telefone do paciente, e com
 * números longos e e-mails mascarados.
 */
export function falasParaOModelo(falas: FalaDaConversa[]): MensagemDoChat[] {
  return falas
    .filter((fala) => !fala.interna && fala.remetente !== 'SISTEMA')
    .slice(-MENSAGENS_NO_CONTEXTO)
    .map((fala) => ({
      role: fala.remetente === 'CLIENTE' ? 'user' : 'assistant',
      content: fala.texto?.trim()
        ? minimizar(fala.texto.trim())
        : (MIDIA[fala.tipo] ?? '[mensagem sem texto]'),
    }));
}

/**
 * O que o modelo recebe como papel. Lote 6: uma secretária nova, sem ramo
 * suposto. Ela só sabe o que está escrito aqui; o que não souber, a equipe
 * confirma.
 */
export function instrucoes(entrada: {
  empresa: string;
  perfil: PerfilDaSecretaria;
  servicos: string[];
  /** Lote 6: só os itens da base que têm a ver com a conversa. */
  conhecimentos?: Pick<ItemDeConhecimento, 'tipo' | 'titulo' | 'conteudo'>[];
  /** Lote 6: como a equipe quer que ela atenda; todos os ativos. */
  ensinamentos?: string[];
}): string {
  const { empresa: nomeDaEmpresa, perfil, servicos } = entrada;
  const ramo = perfil.ramo.trim();

  return [
    `Você é a secretária de atendimento da ${nomeDaEmpresa} no WhatsApp.${
      ramo ? ` A empresa: ${ramo}.` : ''
    }`,
    'Você é nova na empresa e só sabe o que está escrito abaixo.',
    `Escreva a próxima resposta ao cliente: em português, ${TONS[perfil.tom]}, com no máximo três frases.`,
    'Regras:',
    '- Não invente preço, prazo, horário, endereço, estoque ou qualquer informação que não esteja escrita abaixo. Se não souber, diga que vai confirmar com a equipe e que alguém responde em instantes.',
    '- Não feche venda, não marque horário e não confirme pagamento: quem faz isso é a equipe.',
    '- Nunca oriente sobre sintoma, dor, diagnóstico, remédio ou urgência. Nesses casos, diga só que uma pessoa da equipe vai responder em instantes.',
    '',
    ...blocoDeEnsinamentos(entrada.ensinamentos ?? []),
    ...(servicos.length ? [`Serviços do menu: ${servicos.join(', ')}.`, ''] : []),
    blocoDeConhecimento(entrada.conhecimentos ?? []),
    '',
    'Responda só com um JSON, sem texto fora dele:',
    '{"resposta": "<texto>", "conhecimento": <número do item, ou 0>, "variosAssuntos": <true|false>, "saude": <true|false>}',
    '"conhecimento" é o número entre colchetes do item que, sozinho, responde à última mensagem do cliente; 0 se nenhum responde. "variosAssuntos" é true se a mensagem pergunta mais de uma coisa. "saude" é true se a conversa fala de sintoma, dor, tratamento de saúde em curso ou urgência.',
  ].join('\n');
}

export interface LeituraDoModelo {
  resposta: string;
  /** Lote 6: o número do item da base que responde, contado de 1. */
  conhecimento: number | null;
  variosAssuntos: boolean;
  saude: boolean;
  /** `false` quando o modelo saiu do formato: aí nada sai sozinho. */
  noFormato: boolean;
}

export const RESPOSTA_MAXIMA = 1000;

/**
 * Lê o que o modelo devolveu. Fora do formato, o texto inteiro vira a
 * sugestão (ainda serve para a equipe) e o resto fica no lado seguro.
 */
export function lerResposta(conteudo: string): LeituraDoModelo {
  const fora = (): LeituraDoModelo => ({
    resposta: conteudo.trim().slice(0, RESPOSTA_MAXIMA),
    conhecimento: null,
    variosAssuntos: true,
    saude: true,
    noFormato: false,
  });

  const inicio = conteudo.indexOf('{');
  const fim = conteudo.lastIndexOf('}');
  if (inicio < 0 || fim <= inicio) return fora();

  let lido: unknown;
  try {
    lido = JSON.parse(conteudo.slice(inicio, fim + 1));
  } catch {
    return fora();
  }

  if (
    !ehObjeto(lido) ||
    typeof lido.resposta !== 'string' ||
    !lido.resposta.trim() ||
    typeof lido.saude !== 'boolean' ||
    typeof lido.variosAssuntos !== 'boolean'
  ) {
    return fora();
  }

  // Número, ou número em texto; 0, ausente ou qualquer outra coisa: nenhum.
  const numero =
    typeof lido.conhecimento === 'string'
      ? Number(lido.conhecimento)
      : lido.conhecimento;
  const conhecimento =
    typeof numero === 'number' && Number.isInteger(numero) && numero > 0
      ? numero
      : null;

  return {
    resposta: lido.resposta.trim().slice(0, RESPOSTA_MAXIMA),
    conhecimento,
    variosAssuntos: lido.variosAssuntos,
    saude: lido.saude,
    noFormato: true,
  };
}

export type Decisao =
  | { tipo: 'enviar'; conhecimento: ItemDeConhecimento; texto: string }
  | { tipo: 'sugerir'; motivo: string | null };

/**
 * Sai sozinha ou fica como sugestão? Cada `if` é uma trava, e o motivo vai
 * para a tela de comparação.
 */
export function decidir(entrada: {
  modo: ModoDoAssistente;
  textoDoCliente: string;
  leitura: LeituraDoModelo;
  /** Os itens que foram ao modelo, na ordem em que foram numerados. */
  usados: ItemDeConhecimento[];
  /** A base ativa inteira, para conferir a pergunta pelas palavras. */
  base: ItemDeConhecimento[];
  conversaComAtendente: boolean;
  sozinhasNasUltimas24h: number;
}): Decisao {
  const { modo, textoDoCliente, leitura } = entrada;

  if (modo !== 'SOZINHA') return { tipo: 'sugerir', motivo: null };

  const citado = leitura.conhecimento
    ? entrada.usados[leitura.conhecimento - 1]
    : undefined;

  const motivo = ((): string | null => {
    if (entrada.conversaComAtendente) return 'Conversa com atendente';
    if (!leitura.noFormato) return 'Modelo respondeu fora do formato';
    if (leitura.saude || falaDeSaude(textoDoCliente))
      return 'Assunto de saúde';
    if (textoDoCliente.length > PERGUNTA_SOZINHA_MAXIMA)
      return 'Mensagem longa';
    if (leitura.variosAssuntos || !leitura.conhecimento)
      return 'Nenhum conhecimento responde sozinho';
    if (!citado) return 'Modelo citou um item que não recebeu';
    if (!citado.respondeSozinha)
      return 'Conhecimento não liberado para responder sozinha';

    // O modelo escolheu; as palavras do cliente confirmam. O item citado
    // precisa ser o primeiro da base inteira, por título ou palavra-chave, e
    // sem empate com outro.
    const [primeiro, segundo] = escolherConhecimentos(
      textoDoCliente,
      entrada.base,
      2,
      Number.POSITIVE_INFINITY,
    );
    if (
      !primeiro ||
      primeiro.item.id !== citado.id ||
      primeiro.nota < NOTA_PARA_SAIR_SOZINHA ||
      (segundo && segundo.nota >= primeiro.nota)
    ) {
      return 'Pergunta não confirmada nas palavras do cliente';
    }

    if (entrada.sozinhasNasUltimas24h >= SOZINHAS_POR_DIA) {
      return 'Limite de respostas sozinhas na conversa';
    }

    return null;
  })();

  if (motivo || !citado) return { tipo: 'sugerir', motivo };

  return {
    tipo: 'enviar',
    conhecimento: citado,
    texto: citado.conteudo.trim(),
  };
}
