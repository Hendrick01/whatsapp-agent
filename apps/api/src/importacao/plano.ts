import { StatusFunil } from '@prisma/client';
import { variantesDeTelefone } from '../cripto/busca';
import { ClienteDaPlanilha, MensagemDaPlanilha, Ocorrencia } from './planilhas';

/**
 * O que a importacao vai fazer com cada linha da planilha de clientes (Lote 10),
 * em funcao pura: a simulacao e a importacao de verdade usam o mesmo plano, e
 * por isso a simulacao nao erra o que vai acontecer.
 *
 * Regras:
 *   - **Quem ja existe e completado, nunca sobrescrito.** So entram os campos
 *     vazios aqui e as etiquetas que faltam. A etapa do funil nao muda: o que
 *     a equipe registrou vale mais que a planilha antiga.
 *   - **O mesmo celular com e sem o nono e a mesma pessoa.** A Meta guarda o
 *     `wa_id` sem o nono para varios DDDs; a outra plataforma pode ter guardado
 *     com ele.
 *   - **Quem ja passou do prazo de retencao fica de fora.** O ultimo contato
 *     conhecido mais antigo que o prazo de lead da LGPD seria anonimizado na
 *     varredura seguinte: importar seria guardar o que a politica manda apagar.
 *   - **O cadastro nasce na data mais antiga conhecida** ("cliente desde", a
 *     primeira mensagem do historico), e o ultimo contato vai para
 *     `contatoAnteriorEm`, que a retencao passa a respeitar.
 */

export interface ClienteExistente {
  id: string;
  telefone: string;
  nome: string | null;
  email: string | null;
  cidade: string | null;
  observacoes: string | null;
  contatoAnteriorEm: Date | null;
  tagIds: string[];
}

export const CAMPOS_COMPLETAVEIS = [
  'nome',
  'email',
  'cidade',
  'observacoes',
  'contatoAnteriorEm',
] as const;

export type CampoCompletavel = (typeof CAMPOS_COMPLETAVEIS)[number];

export interface ClienteACriar {
  linha: number;
  telefone: string;
  nome?: string;
  email?: string;
  cidade?: string;
  observacoes?: string;
  etiquetas: string[];
  statusFunil: StatusFunil;
  criadoEm: Date;
  contatoAnteriorEm: Date | null;
}

export interface ClienteACompletar {
  id: string;
  linha: number;
  telefone: string;
  dados: { [C in CampoCompletavel]?: C extends 'contatoAnteriorEm' ? Date : string };
  /** Nomes das etiquetas que o cliente ainda nao tem. */
  etiquetas: string[];
}

export interface PlanoDeClientes {
  criar: ClienteACriar[];
  completar: ClienteACompletar[];
  semMudanca: number;
  foraDoPrazo: Array<Ocorrencia & { telefone: string }>;
  /** Etiquetas que ainda nao existem na empresa, como vieram escritas. */
  etiquetasNovas: string[];
}

export interface DatasDoHistorico {
  primeira: Date;
  ultima: Date;
}

export interface EntradaDoPlano {
  itens: ClienteDaPlanilha[];
  /** Clientes da empresa, pelo telefone guardado. */
  existentes: Map<string, ClienteExistente>;
  /** Etiquetas da empresa: nome em minusculas → id. */
  etiquetas: Map<string, string>;
  /** Primeira e ultima mensagem do historico importado, por telefone. */
  historico?: Map<string, DatasDoHistorico>;
  corteDoLead: Date;
  prazoDoLeadMeses: number;
  fuso: string;
  agora: Date;
}

const chaveDaEtiqueta = (nome: string) => nome.toLocaleLowerCase('pt-BR');

/** O cliente que ja existe com este telefone, com ou sem o nono. */
export function existentePeloTelefone(
  existentes: Map<string, ClienteExistente>,
  telefone: string,
): ClienteExistente | undefined {
  for (const forma of variantesDeTelefone(telefone)) {
    const cliente = existentes.get(forma);
    if (cliente) return cliente;
  }

  return undefined;
}

function datasConhecidas(
  item: ClienteDaPlanilha,
  historico: DatasDoHistorico | undefined,
): Date[] {
  return [
    item.clienteDesde,
    item.ultimoContato,
    historico?.primeira,
    historico?.ultima,
  ].filter((data): data is Date => data !== undefined);
}

export function planejarClientes(entrada: EntradaDoPlano): PlanoDeClientes {
  const plano: PlanoDeClientes = {
    criar: [],
    completar: [],
    semMudanca: 0,
    foraDoPrazo: [],
    etiquetasNovas: [],
  };
  const novas = new Map<string, string>();

  const etiquetaExiste = (nome: string) =>
    entrada.etiquetas.has(chaveDaEtiqueta(nome));

  const anotarNovas = (nomes: string[]) => {
    for (const nome of nomes) {
      if (!etiquetaExiste(nome) && !novas.has(chaveDaEtiqueta(nome))) {
        novas.set(chaveDaEtiqueta(nome), nome);
      }
    }
  };

  for (const item of entrada.itens) {
    const historico = entrada.historico?.get(item.telefone);
    const datas = datasConhecidas(item, historico);
    const ultimaInteracao =
      datas.length > 0
        ? new Date(Math.max(...datas.map((data) => data.getTime())))
        : null;
    const existente = existentePeloTelefone(entrada.existentes, item.telefone);

    if (existente) {
      const dados: ClienteACompletar['dados'] = {};

      for (const campo of ['nome', 'email', 'cidade', 'observacoes'] as const) {
        const valor = item[campo];
        if (valor && !existente[campo]) dados[campo] = valor;
      }

      if (ultimaInteracao && !existente.contatoAnteriorEm) {
        dados.contatoAnteriorEm = ultimaInteracao;
      }

      const jaTem = new Set(existente.tagIds);
      const etiquetas = item.etiquetas.filter((nome) => {
        const id = entrada.etiquetas.get(chaveDaEtiqueta(nome));
        return id === undefined || !jaTem.has(id);
      });

      if (Object.keys(dados).length === 0 && etiquetas.length === 0) {
        plano.semMudanca++;
        continue;
      }

      anotarNovas(etiquetas);
      plano.completar.push({
        id: existente.id,
        linha: item.linha,
        telefone: existente.telefone,
        dados,
        etiquetas,
      });
      continue;
    }

    if (ultimaInteracao && ultimaInteracao < entrada.corteDoLead) {
      plano.foraDoPrazo.push({
        linha: item.linha,
        telefone: item.telefone,
        motivo: `último contato em ${ultimaInteracao.toLocaleDateString(
          'pt-BR',
          { timeZone: entrada.fuso },
        )}, além dos ${entrada.prazoDoLeadMeses} meses que a LGPD deixa guardar`,
      });
      continue;
    }

    anotarNovas(item.etiquetas);
    plano.criar.push({
      linha: item.linha,
      telefone: item.telefone,
      ...(item.nome ? { nome: item.nome } : {}),
      ...(item.email ? { email: item.email } : {}),
      ...(item.cidade ? { cidade: item.cidade } : {}),
      ...(item.observacoes ? { observacoes: item.observacoes } : {}),
      etiquetas: item.etiquetas,
      statusFunil: item.etapa ?? StatusFunil.NOVO_LEAD,
      criadoEm:
        datas.length > 0
          ? new Date(Math.min(...datas.map((data) => data.getTime())))
          : entrada.agora,
      contatoAnteriorEm: ultimaInteracao,
    });
  }

  plano.etiquetasNovas = [...novas.values()];

  return plano;
}

export interface PlanoDoHistorico {
  gravar: MensagemDaPlanilha[];
  /** Ja estavam aqui (importacao anterior) ou repetidas no proprio arquivo. */
  jaImportadas: number;
  /** De cliente que ficou de fora pelo prazo da LGPD. */
  foraDoPrazo: number;
}

/** A mesma mensagem: mesmo dono, mesmo instante, mesmo lado, mesmo texto. */
export function chaveDaMensagem(
  dono: string,
  mensagem: { enviadaEm: Date; doCliente: boolean; texto: string },
): string {
  return `${dono}|${mensagem.enviadaEm.getTime()}|${mensagem.doCliente ? 'c' : 'e'}|${mensagem.texto}`;
}

/**
 * Quais mensagens do historico entram. Importar o mesmo arquivo duas vezes
 * nao duplica a conversa: a mensagem igual a uma ja importada para o mesmo
 * cliente fica de fora.
 */
export function planejarHistorico(entrada: {
  /** Com o telefone ja no formato do cliente a que pertencem. */
  mensagens: MensagemDaPlanilha[];
  /**
   * Quem e o dono de cada telefone: o id do cliente que ja existe, o proprio
   * telefone para quem sera criado, ou `null` para quem ficou de fora.
   */
  dono: (telefone: string) => string | null;
  /** Chaves (`chaveDaMensagem`) do que ja foi importado antes. */
  jaImportadas: Set<string>;
}): PlanoDoHistorico {
  const plano: PlanoDoHistorico = { gravar: [], jaImportadas: 0, foraDoPrazo: 0 };
  const vistas = new Set(entrada.jaImportadas);

  for (const mensagem of entrada.mensagens) {
    const dono = entrada.dono(mensagem.telefone);

    if (dono === null) {
      plano.foraDoPrazo++;
      continue;
    }

    const chave = chaveDaMensagem(dono, mensagem);

    if (vistas.has(chave)) {
      plano.jaImportadas++;
      continue;
    }

    vistas.add(chave);
    plano.gravar.push(mensagem);
  }

  return plano;
}
