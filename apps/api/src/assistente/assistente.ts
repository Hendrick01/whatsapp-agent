import { normalizar } from '../atendimento/escolha-digitada';

/**
 * Assistente de IA em três degraus (Lote 3, item 18 do comparativo com o guia
 * de plataforma de atendimento).
 *
 *   - **Sombra**: o modelo escreve o que responderia, numa nota que só a
 *     equipe vê. Nada sai para o paciente; a sugestão fica guardada para
 *     comparar com o que o atendente respondeu.
 *   - **Copiloto**: a mesma sugestão, com "Usar esta resposta". Quem envia
 *     continua sendo o atendente.
 *   - **Sozinha**: responde sozinha só pergunta de fato fixo (endereço,
 *     horário, convênios, pagamento), uma por vez, e o texto vem do arquivo de
 *     fatos da clínica, nunca do modelo. O resto cai no copiloto.
 *
 * As travas estão aqui, no código, fora do modelo: assunto de saúde nunca sai
 * sozinho, mesmo que o modelo diga que não é; o assunto precisa aparecer nas
 * palavras do paciente, e não só na leitura do modelo; conversa que alguém
 * assumiu é respondida pela pessoa.
 *
 * O contrato com o modelo é o de chat do OpenAI (POST com JSON), que servidores
 * próprios (vLLM, Ollama, llama.cpp) e serviços externos falam igual: trocar de
 * modelo é trocar a URL do ambiente.
 */

export const MODOS = ['DESLIGADO', 'SOMBRA', 'COPILOTO', 'SOZINHA'] as const;

export type ModoDoAssistente = (typeof MODOS)[number];

export const ASSUNTOS = {
  endereco: 'Endereço e como chegar',
  horario: 'Horário de funcionamento',
  convenios: 'Convênios aceitos',
  pagamento: 'Formas de pagamento',
} as const;

export type Assunto = keyof typeof ASSUNTOS;

export const NOMES_DOS_ASSUNTOS = Object.keys(ASSUNTOS) as Assunto[];

export const FATO_MAXIMO = 600;

/**
 * O que a clínica confirma antes de ligar o assistente (aviso "Dado de saúde
 * e IA" do comparativo). Não substitui a revisão jurídica: registra quem disse
 * que ela foi feita.
 */
export const CONFIRMACOES = {
  avisoDePrivacidade:
    'O aviso de privacidade da clínica diz que um assistente automatizado lê a conversa.',
  contratoSemTreino:
    'O contrato com quem roda o modelo proíbe usar as conversas para treinar modelo.',
  transferencia:
    'Se o modelo roda fora do Brasil, a clínica tem base legal para a transferência dos dados.',
  revisaoJuridica:
    'Houve revisão jurídica antes de ligar o assistente para pacientes.',
} as const;

export type Confirmacao = keyof typeof CONFIRMACOES;

export const NOMES_DAS_CONFIRMACOES = Object.keys(
  CONFIRMACOES,
) as Confirmacao[];

export interface ConfigDoAssistente {
  modo: ModoDoAssistente;
  fatos: Record<Assunto, string>;
  /** Quem confirmou os itens de `CONFIRMACOES`, e quando. */
  confirmacao: { usuarioId: string; em: string } | null;
}

export const CONFIG_PADRAO: ConfigDoAssistente = {
  modo: 'DESLIGADO',
  fatos: { endereco: '', horario: '', convenios: '', pagamento: '' },
  confirmacao: null,
};

/** Quantas falas recentes o modelo vê. O resto da conversa não sai daqui. */
export const MENSAGENS_NO_CONTEXTO = 10;

/** Respostas sozinhas por conversa em 24 h: trava contra conversa em loop. */
export const SOZINHAS_POR_DIA = 3;

/** Pergunta longa raramente é um assunto só. */
export const PERGUNTA_SOZINHA_MAXIMA = 200;

const ehObjeto = (valor: unknown): valor is Record<string, unknown> =>
  !!valor && typeof valor === 'object' && !Array.isArray(valor);

const ehModo = (valor: unknown): valor is ModoDoAssistente =>
  typeof valor === 'string' && (MODOS as readonly string[]).includes(valor);

/** Leitura tolerante do JSON da clínica: o que não serve fica no padrão. */
export function configGuardada(valor: unknown): ConfigDoAssistente {
  if (!ehObjeto(valor)) return structuredClone(CONFIG_PADRAO);

  const fatos = { ...CONFIG_PADRAO.fatos };

  if (ehObjeto(valor.fatos)) {
    for (const assunto of NOMES_DOS_ASSUNTOS) {
      const fato = valor.fatos[assunto];
      if (typeof fato === 'string') fatos[assunto] = fato;
    }
  }

  const confirmacao =
    ehObjeto(valor.confirmacao) &&
    typeof valor.confirmacao.usuarioId === 'string' &&
    typeof valor.confirmacao.em === 'string'
      ? { usuarioId: valor.confirmacao.usuarioId, em: valor.confirmacao.em }
      : null;

  // Sem confirmação registrada, ligado não vale: volta a desligado.
  const modo = ehModo(valor.modo) && confirmacao ? valor.modo : 'DESLIGADO';

  return { modo, fatos, confirmacao };
}

export interface AlteracaoDoAssistente {
  modo?: unknown;
  fatos?: unknown;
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

  if (alteracao.fatos !== undefined) {
    if (!ehObjeto(alteracao.fatos)) return 'Informe os fatos como um objeto';

    for (const [assunto, fato] of Object.entries(alteracao.fatos)) {
      if (!(NOMES_DOS_ASSUNTOS as string[]).includes(assunto)) {
        return `Assunto desconhecido: "${assunto}"`;
      }
      if (typeof fato !== 'string') return `Informe "${assunto}" como texto`;
      if (fato.trim().length > FATO_MAXIMO) {
        return `${ASSUNTOS[assunto as Assunto]}: passou de ${FATO_MAXIMO} caracteres`;
      }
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
 * Pistas de cada assunto nas palavras do paciente. O modelo classifica, mas
 * só sai sozinho se o paciente também usou uma pista daquele assunto, e de
 * nenhum outro.
 */
const PISTAS: Record<Assunto, RegExp[]> = {
  endereco: [
    /\bendere/,
    /\bonde (fica|e|voces)/,
    /\blocaliza/,
    /\bcomo (chego|chegar|faco pra chegar)/,
    /\bestaciona/,
    /\bperto de\b/,
    /\bqual (a )?rua\b/,
  ],
  horario: [
    /\bhorario/,
    /\bque horas\b/,
    /\b(abre|abrem|fecha|fecham|funciona|funcionam)\b/,
    /\bsabado/,
    /\bdomingo/,
    /\bferiado/,
  ],
  convenios: [
    /\bconvenio/,
    /\bplano(s)? (odonto|de saude|dental)/,
    /\baceita(m)? (o )?plano/,
    /\bplano\b/,
    /\bunimed\b/,
    /\bamil\b/,
    /\bbradesco\b/,
    /\bsulamerica\b/,
    /\bodontoprev\b/,
    /\bparticular\b/,
  ],
  pagamento: [
    /\bpagamento/,
    /\bpaga(r)?\b/,
    /\bcartao\b/,
    /\bpix\b/,
    /\bparcel/,
    /\bboleto/,
    /\bdinheiro\b/,
    /\bdebito\b/,
    /\bcredito\b/,
    /\ba vista\b/,
  ],
};

export function assuntosNasPalavras(texto: string): Assunto[] {
  const limpo = normalizar(texto);
  return NOMES_DOS_ASSUNTOS.filter((assunto) =>
    PISTAS[assunto].some((pista) => pista.test(limpo)),
  );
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

export function instrucoes(
  nomeDaClinica: string,
  fatos: Record<Assunto, string>,
  servicos: string[],
): string {
  const linhasDeFato = NOMES_DOS_ASSUNTOS.map(
    (assunto) =>
      `- ${ASSUNTOS[assunto]}: ${fatos[assunto].trim() || '(não informado)'}`,
  ).join('\n');

  return [
    `Você ajuda a equipe de atendimento da ${nomeDaClinica}, uma clínica odontológica, no WhatsApp.`,
    'Escreva a próxima resposta que um atendente da clínica mandaria ao paciente: em português, cordial, com no máximo três frases.',
    'Regras:',
    '- Nunca fale de sintoma, dor, diagnóstico, remédio ou urgência. Nesses casos, diga só que uma pessoa da equipe vai responder em instantes.',
    '- Não invente preço, horário de consulta, endereço ou qualquer informação que não esteja nos fatos abaixo. Sem a informação, diga que a equipe confirma.',
    '- Não marque nem confirme consulta: quem marca é a equipe.',
    '',
    'Fatos da clínica:',
    linhasDeFato,
    '',
    `Serviços: ${servicos.join(', ')}.`,
    '',
    'Responda só com um JSON, sem texto fora dele:',
    `{"resposta": "<texto>", "assunto": "<${NOMES_DOS_ASSUNTOS.join('|')}|nenhum>", "variosAssuntos": <true|false>, "saude": <true|false>}`,
    '"assunto" é o fato que a última mensagem do paciente pergunta, se for um só; "saude" é true se a conversa fala de sintoma, dor, tratamento em curso ou urgência.',
  ].join('\n');
}

export interface LeituraDoModelo {
  resposta: string;
  assunto: Assunto | null;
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
    assunto: null,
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

  const assunto =
    typeof lido.assunto === 'string' &&
    (NOMES_DOS_ASSUNTOS as string[]).includes(lido.assunto)
      ? (lido.assunto as Assunto)
      : null;

  return {
    resposta: lido.resposta.trim().slice(0, RESPOSTA_MAXIMA),
    assunto,
    variosAssuntos: lido.variosAssuntos,
    saude: lido.saude,
    noFormato: true,
  };
}

export type Decisao =
  | { tipo: 'enviar'; assunto: Assunto; texto: string }
  | { tipo: 'sugerir'; motivo: string | null };

/**
 * Sai sozinha ou fica como sugestão? Cada `if` é uma trava, e o motivo vai
 * para a tela de comparação.
 */
export function decidir(entrada: {
  modo: ModoDoAssistente;
  fatos: Record<Assunto, string>;
  textoDoPaciente: string;
  leitura: LeituraDoModelo;
  conversaComAtendente: boolean;
  sozinhasNasUltimas24h: number;
}): Decisao {
  const { modo, fatos, textoDoPaciente, leitura } = entrada;

  if (modo !== 'SOZINHA') return { tipo: 'sugerir', motivo: null };

  const motivo = ((): string | null => {
    if (entrada.conversaComAtendente) return 'Conversa com atendente';
    if (!leitura.noFormato) return 'Modelo respondeu fora do formato';
    if (leitura.saude || falaDeSaude(textoDoPaciente))
      return 'Assunto de saúde';
    if (textoDoPaciente.length > PERGUNTA_SOZINHA_MAXIMA)
      return 'Mensagem longa';
    if (leitura.variosAssuntos || !leitura.assunto)
      return 'Não é pergunta de fato fixo';

    const nasPalavras = assuntosNasPalavras(textoDoPaciente);
    if (nasPalavras.length !== 1 || nasPalavras[0] !== leitura.assunto) {
      return 'Assunto não confirmado nas palavras do paciente';
    }

    if (!fatos[leitura.assunto].trim()) return 'Fato não preenchido';
    if (entrada.sozinhasNasUltimas24h >= SOZINHAS_POR_DIA) {
      return 'Limite de respostas sozinhas na conversa';
    }

    return null;
  })();

  if (motivo || !leitura.assunto) return { tipo: 'sugerir', motivo };

  return {
    tipo: 'enviar',
    assunto: leitura.assunto,
    texto: fatos[leitura.assunto].trim(),
  };
}
