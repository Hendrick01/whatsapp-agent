import { StatusFunil } from '@prisma/client';
import { normalizarParaBusca, variantesDeTelefone } from '../cripto/busca';
import { deslocamentoDoFuso } from '../metricas/custo-meta';
import { lerCsv } from './csv';

/**
 * As duas planilhas de quem vem de outra plataforma (Lote 10, item 24 do
 * comparativo): a de clientes e a do historico de conversas.
 *
 * Nenhuma plataforma exporta com os mesmos nomes de coluna, entao cada campo
 * aceita os apelidos mais comuns ("Celular", "WhatsApp", "Telefone"...),
 * comparados sem acento e sem caixa. Coluna desconhecida nao e erro: vai para
 * `colunasIgnoradas`, que a simulacao mostra.
 *
 * Linha com **erro** fica de fora da importacao; linha com **aviso** entra sem
 * o campo que nao deu para ler (um e-mail torto nao deve barrar o cliente).
 */

export interface Ocorrencia {
  linha: number;
  motivo: string;
}

export interface Leitura<T> {
  itens: T[];
  erros: Ocorrencia[];
  avisos: Ocorrencia[];
  colunasIgnoradas: string[];
}

export interface ClienteDaPlanilha {
  linha: number;
  telefone: string;
  nome?: string;
  email?: string;
  cidade?: string;
  observacoes?: string;
  etiquetas: string[];
  etapa?: StatusFunil;
  clienteDesde?: Date;
  ultimoContato?: Date;
}

export interface MensagemDaPlanilha {
  linha: number;
  telefone: string;
  enviadaEm: Date;
  /** `true` quando quem escreveu foi o cliente; `false`, a empresa. */
  doCliente: boolean;
  /** Quem respondeu pela empresa, quando a planilha diz ("Ana", "Bot"). */
  autor?: string;
  texto: string;
}

export interface OpcoesDeLeitura {
  /** Fuso da empresa: data sem fuso na planilha e hora local dela. */
  fuso: string;
  agora: Date;
}

export const LIMITES = {
  nome: 120,
  email: 254,
  cidade: 80,
  observacoes: 2000,
  etiqueta: 40,
  etiquetas: 10,
  autor: 80,
  texto: 4096,
} as const;

const APELIDO_DO_TELEFONE = [
  'telefone',
  'celular',
  'whatsapp',
  'fone',
  'numero',
  'telefone celular',
  'numero do whatsapp',
  'phone',
  'phone number',
];

const COLUNAS_DE_CLIENTES = {
  telefone: APELIDO_DO_TELEFONE,
  nome: ['nome', 'nome completo', 'cliente', 'name'],
  email: ['email', 'e mail'],
  cidade: ['cidade', 'municipio', 'city'],
  observacoes: [
    'observacoes',
    'observacao',
    'obs',
    'notas',
    'anotacoes',
    'notes',
  ],
  etiquetas: ['etiquetas', 'etiqueta', 'tags', 'tag', 'marcadores', 'labels'],
  etapa: ['etapa', 'status', 'funil', 'estagio', 'etapa do funil'],
  clienteDesde: [
    'cliente desde',
    'criado em',
    'cadastro',
    'data de cadastro',
    'data do cadastro',
    'created at',
  ],
  ultimoContato: [
    'ultimo contato',
    'ultima mensagem',
    'ultima interacao',
    'ultima conversa',
    'last contact',
  ],
} satisfies Record<string, string[]>;

const COLUNAS_DO_HISTORICO = {
  telefone: APELIDO_DO_TELEFONE,
  data: [
    'data',
    'data hora',
    'data e hora',
    'quando',
    'enviada em',
    'horario',
    'date',
    'timestamp',
  ],
  de: ['de', 'remetente', 'quem enviou', 'enviada por', 'autor', 'direcao', 'from'],
  texto: ['texto', 'mensagem', 'conteudo', 'message', 'body', 'text'],
} satisfies Record<string, string[]>;

const ETAPAS: Record<string, StatusFunil> = {
  'novo lead': StatusFunil.NOVO_LEAD,
  novo: StatusFunil.NOVO_LEAD,
  lead: StatusFunil.NOVO_LEAD,
  'em atendimento': StatusFunil.EM_ATENDIMENTO,
  atendimento: StatusFunil.EM_ATENDIMENTO,
  orcamento: StatusFunil.ORCAMENTO,
  agendado: StatusFunil.AGENDADO,
  concluido: StatusFunil.CONCLUIDO,
  atendido: StatusFunil.CONCLUIDO,
  faltou: StatusFunil.FALTOU,
  perdido: StatusFunil.PERDIDO,
};

/** Quem escreveu foi o cliente. Qualquer outro valor e a empresa. */
const DO_CLIENTE = new Set([
  'cliente',
  'contato',
  'paciente',
  'lead',
  'recebida',
  'entrada',
  'in',
  'inbound',
  'incoming',
]);

/** Valores que dizem "a empresa" sem dizer quem: nao viram autor. */
const DA_EMPRESA_SEM_NOME = new Set([
  'empresa',
  'equipe',
  'atendente',
  'enviada',
  'saida',
  'out',
  'outbound',
  'outgoing',
]);

/** "Data de Cadastro" → "data de cadastro"; "E-mail" → "e mail". */
export function normalizarCabecalho(nome: string): string {
  return normalizarParaBusca(nome)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Telefone como o WhatsApp usa: so digitos, com o 55 na frente.
 *
 * Numero sem codigo de pais (10 ou 11 digitos, com DDD) e brasileiro; o 0 de
 * tronco ("011...") sai. Numero de outro pais so vale com `+` ou `00` na
 * frente — sem isso, 12 digitos sem 55 e mais provavelmente um erro de
 * digitacao do que um telefone estrangeiro.
 */
export function lerTelefone(texto: string): string | null {
  const limpo = texto.trim();
  const internacional = limpo.startsWith('+') || limpo.startsWith('00');
  let digitos = limpo.replace(/\D/g, '');

  if (limpo.startsWith('00')) {
    digitos = digitos.slice(2);
  } else if (!internacional) {
    digitos = digitos.replace(/^0+/, '');

    if (digitos.length === 10 || digitos.length === 11) {
      digitos = `55${digitos}`;
    }
  }

  if (digitos.startsWith('55')) {
    // DDD de 11 a 99; celular com o nono (9 + 8 digitos) ou numero de 8
    // digitos — fixo, ou celular antigo como a Meta ainda devolve.
    return /^55[1-9][1-9](9\d{8}|[2-9]\d{7})$/.test(digitos) ? digitos : null;
  }

  return internacional && /^[1-9]\d{7,14}$/.test(digitos) ? digitos : null;
}

function instanteNoFuso(
  partes: [number, number, number, number, number, number],
  fuso: string,
): Date {
  const [ano, mes, dia, hora, minuto, segundo] = partes;
  const comoUtc = Date.UTC(ano, mes - 1, dia, hora, minuto, segundo);
  const aproximado = comoUtc - deslocamentoDoFuso(new Date(comoUtc), fuso);

  // Segunda passada: na virada de horario de verao o deslocamento do
  // instante certo pode ser outro.
  return new Date(comoUtc - deslocamentoDoFuso(new Date(aproximado), fuso));
}

function dataValida(ano: number, mes: number, dia: number): boolean {
  const data = new Date(Date.UTC(ano, mes - 1, dia));

  return (
    data.getUTCFullYear() === ano &&
    data.getUTCMonth() === mes - 1 &&
    data.getUTCDate() === dia
  );
}

const DATA_BR =
  /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})(?:[\sT,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
const DATA_ISO =
  /^(\d{4})-(\d{2})-(\d{2})(?:[\sT](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;

/**
 * Data da planilha: `dd/mm/aaaa` (com ou sem hora, como o Excel brasileiro
 * mostra) ou ISO (`aaaa-mm-dd`, como os sistemas exportam). Sem fuso, e a hora
 * local da empresa. Devolve o motivo quando nao da para ler.
 */
export function lerData(
  texto: string,
  { fuso, agora }: OpcoesDeLeitura,
): Date | string {
  const limpo = texto.trim();
  let data: Date;

  const br = DATA_BR.exec(limpo);
  const iso = br ? null : DATA_ISO.exec(limpo);

  if (br) {
    const dia = Number(br[1]);
    const mes = Number(br[2]);
    const ano = br[3].length === 2 ? 2000 + Number(br[3]) : Number(br[3]);

    if (mes > 12) {
      return `data "${limpo}" com mês ${mes}: a planilha está no formato mês/dia?`;
    }
    if (!dataValida(ano, mes, dia)) return `data "${limpo}" não existe`;

    const hora = Number(br[4] ?? 0);
    const minuto = Number(br[5] ?? 0);
    const segundo = Number(br[6] ?? 0);

    if (hora > 23 || minuto > 59 || segundo > 59) {
      return `hora de "${limpo}" não existe`;
    }

    data = instanteNoFuso([ano, mes, dia, hora, minuto, segundo], fuso);
  } else if (iso) {
    const [ano, mes, dia] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];

    if (!dataValida(ano, mes, dia)) return `data "${limpo}" não existe`;

    const hora = Number(iso[4] ?? 0);
    const minuto = Number(iso[5] ?? 0);
    const segundo = Number(iso[6] ?? 0);

    if (hora > 23 || minuto > 59 || segundo > 59) {
      return `hora de "${limpo}" não existe`;
    }

    if (iso[7]) {
      const zona = iso[7].toUpperCase();
      const minutosDoFuso =
        zona === 'Z'
          ? 0
          : (zona.startsWith('-') ? -1 : 1) *
            (Number(zona.slice(1, 3)) * 60 + Number(zona.slice(-2)));

      data = new Date(
        Date.UTC(ano, mes - 1, dia, hora, minuto, segundo) -
          minutosDoFuso * 60_000,
      );
    } else {
      data = instanteNoFuso([ano, mes, dia, hora, minuto, segundo], fuso);
    }
  } else {
    return `data "${limpo}" fora do formato dd/mm/aaaa`;
  }

  // Uma hora de folga para relogio de servidor adiantado.
  if (data.getTime() > agora.getTime() + 60 * 60 * 1000) {
    return `data "${limpo}" no futuro: dia e mês estão trocados?`;
  }

  return data;
}

interface Colunas<C extends string> {
  /** Indice da coluna de cada campo encontrado. */
  indice: Partial<Record<C, number>>;
  ignoradas: string[];
}

function mapearColunas<C extends string>(
  cabecalho: string[],
  apelidos: Record<C, string[]>,
): Colunas<C> {
  const indice: Partial<Record<C, number>> = {};
  const ignoradas: string[] = [];
  const campos = Object.keys(apelidos) as C[];

  cabecalho.forEach((nome, posicao) => {
    const normalizado = normalizarCabecalho(nome);
    const campo = campos.find((c) => apelidos[c].includes(normalizado));

    // Duas colunas para o mesmo campo: vale a primeira.
    if (campo && indice[campo] === undefined) {
      indice[campo] = posicao;
    } else if (nome.trim()) {
      ignoradas.push(nome.trim());
    }
  });

  return { indice, ignoradas };
}

function valor<C extends string>(
  colunas: Colunas<C>,
  campos: string[],
  campo: C,
): string {
  const posicao = colunas.indice[campo];

  return posicao === undefined ? '' : (campos[posicao] ?? '').trim();
}

function semColuna(nome: string): Leitura<never> {
  return {
    itens: [],
    erros: [{ linha: 1, motivo: `falta a coluna "${nome}" no cabeçalho` }],
    avisos: [],
    colunasIgnoradas: [],
  };
}

/** Separa "Retorno, VIP; Indicação" em etiquetas, sem repetir. */
export function lerEtiquetas(texto: string): string[] {
  const vistas = new Map<string, string>();

  for (const parte of texto.split(/[,;|]/)) {
    const etiqueta = parte.trim().replace(/\s+/g, ' ');

    if (etiqueta && !vistas.has(etiqueta.toLocaleLowerCase('pt-BR'))) {
      vistas.set(etiqueta.toLocaleLowerCase('pt-BR'), etiqueta);
    }
  }

  return [...vistas.values()];
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Planilha de clientes: uma linha por telefone. */
export function lerClientes(
  texto: string,
  opcoes: OpcoesDeLeitura,
): Leitura<ClienteDaPlanilha> {
  const csv = lerCsv(texto);
  const colunas = mapearColunas(csv.cabecalho, COLUNAS_DE_CLIENTES);

  if (colunas.indice.telefone === undefined) return semColuna('telefone');

  const leitura: Leitura<ClienteDaPlanilha> = {
    itens: [],
    erros: [],
    avisos: [],
    colunasIgnoradas: colunas.ignoradas,
  };
  // Mesmo telefone com e sem o nono e a mesma pessoa.
  const linhaDoTelefone = new Map<string, number>();

  for (const { linha, campos } of csv.registros) {
    const campo = (c: keyof typeof COLUNAS_DE_CLIENTES) =>
      valor(colunas, campos, c);
    const aviso = (motivo: string) => leitura.avisos.push({ linha, motivo });
    const brutoDoTelefone = campo('telefone');
    const telefone = lerTelefone(brutoDoTelefone);

    if (!telefone) {
      leitura.erros.push({
        linha,
        motivo: brutoDoTelefone
          ? `telefone "${brutoDoTelefone}" inválido`
          : 'telefone vazio',
      });
      continue;
    }

    const repetida = variantesDeTelefone(telefone)
      .map((forma) => linhaDoTelefone.get(forma))
      .find((anterior) => anterior !== undefined);

    if (repetida !== undefined) {
      leitura.erros.push({
        linha,
        motivo: `telefone repetido (já está na linha ${repetida})`,
      });
      continue;
    }

    linhaDoTelefone.set(telefone, linha);

    const cliente: ClienteDaPlanilha = { linha, telefone, etiquetas: [] };

    const nome = campo('nome');
    if (nome.length > LIMITES.nome) {
      aviso(`nome com mais de ${LIMITES.nome} caracteres ficou de fora`);
    } else if (nome) {
      cliente.nome = nome;
    }

    const email = campo('email');
    if (email && (!EMAIL.test(email) || email.length > LIMITES.email)) {
      aviso(`e-mail "${email}" inválido ficou de fora`);
    } else if (email) {
      cliente.email = email.toLowerCase();
    }

    const cidade = campo('cidade');
    if (cidade.length > LIMITES.cidade) {
      aviso(`cidade com mais de ${LIMITES.cidade} caracteres ficou de fora`);
    } else if (cidade) {
      cliente.cidade = cidade;
    }

    const observacoes = campo('observacoes');
    if (observacoes.length > LIMITES.observacoes) {
      aviso(
        `observações com mais de ${LIMITES.observacoes} caracteres ficaram de fora`,
      );
    } else if (observacoes) {
      cliente.observacoes = observacoes;
    }

    const etiquetas = lerEtiquetas(campo('etiquetas'));
    const longas = etiquetas.filter((e) => e.length > LIMITES.etiqueta);
    if (longas.length > 0) {
      aviso(`etiqueta com mais de ${LIMITES.etiqueta} caracteres ficou de fora`);
    }
    cliente.etiquetas = etiquetas.filter((e) => e.length <= LIMITES.etiqueta);
    if (cliente.etiquetas.length > LIMITES.etiquetas) {
      aviso(`só as ${LIMITES.etiquetas} primeiras etiquetas entram`);
      cliente.etiquetas = cliente.etiquetas.slice(0, LIMITES.etiquetas);
    }

    const etapa = campo('etapa');
    if (etapa) {
      const status = ETAPAS[normalizarCabecalho(etapa)];

      if (status) {
        cliente.etapa = status;
      } else {
        aviso(`etapa "${etapa}" desconhecida; fica como novo lead`);
      }
    }

    for (const nomeDoCampo of ['clienteDesde', 'ultimoContato'] as const) {
      const bruto = campo(nomeDoCampo);
      if (!bruto) continue;

      const data = lerData(bruto, opcoes);
      if (typeof data === 'string') {
        aviso(`${data}; o campo ficou de fora`);
      } else {
        cliente[nomeDoCampo] = data;
      }
    }

    leitura.itens.push(cliente);
  }

  return leitura;
}

/** Planilha do historico: uma linha por mensagem. */
export function lerHistorico(
  texto: string,
  opcoes: OpcoesDeLeitura,
): Leitura<MensagemDaPlanilha> {
  const csv = lerCsv(texto);
  const colunas = mapearColunas(csv.cabecalho, COLUNAS_DO_HISTORICO);

  for (const obrigatoria of ['telefone', 'data', 'de', 'texto'] as const) {
    if (colunas.indice[obrigatoria] === undefined) {
      return semColuna(obrigatoria);
    }
  }

  const leitura: Leitura<MensagemDaPlanilha> = {
    itens: [],
    erros: [],
    avisos: [],
    colunasIgnoradas: colunas.ignoradas,
  };

  for (const { linha, campos } of csv.registros) {
    const campo = (c: keyof typeof COLUNAS_DO_HISTORICO) =>
      valor(colunas, campos, c);
    const erro = (motivo: string) => leitura.erros.push({ linha, motivo });

    const brutoDoTelefone = campo('telefone');
    const telefone = lerTelefone(brutoDoTelefone);
    if (!telefone) {
      erro(
        brutoDoTelefone
          ? `telefone "${brutoDoTelefone}" inválido`
          : 'telefone vazio',
      );
      continue;
    }

    const brutoDaData = campo('data');
    const enviadaEm = brutoDaData ? lerData(brutoDaData, opcoes) : 'data vazia';
    if (typeof enviadaEm === 'string') {
      erro(enviadaEm);
      continue;
    }

    const de = campo('de');
    if (!de) {
      erro('coluna "de" vazia: não dá para saber quem escreveu');
      continue;
    }

    const texto = campo('texto');
    if (!texto) {
      erro('mensagem sem texto');
      continue;
    }
    if (texto.length > LIMITES.texto) {
      erro(`mensagem com mais de ${LIMITES.texto} caracteres`);
      continue;
    }

    const quem = normalizarCabecalho(de);
    const doCliente = DO_CLIENTE.has(quem);
    const mensagem: MensagemDaPlanilha = {
      linha,
      telefone,
      enviadaEm,
      doCliente,
      texto,
    };

    if (!doCliente && !DA_EMPRESA_SEM_NOME.has(quem)) {
      mensagem.autor = de.slice(0, LIMITES.autor);
    }

    leitura.itens.push(mensagem);
  }

  return leitura;
}
