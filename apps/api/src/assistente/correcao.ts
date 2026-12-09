import { TipoDeConhecimento } from '@prisma/client';
import { normalizar } from '../atendimento/escolha-digitada';
import { minimizar } from './assistente';
import { CONTEUDO_MAXIMO, TITULO_MAXIMO } from './conhecimento';

/**
 * "Ensinar isso" (Lote 6): a resposta que a equipe deu a um cliente vira o
 * rascunho de um conhecimento. O que vai para a base vale para todos os
 * clientes, então o rascunho sai sem o nome, o telefone e o e-mail de quem
 * perguntou, marcados entre colchetes para alguém da equipe revisar. Nada é
 * salvo daqui: quem salva é a pessoa, depois de ler.
 */

export const NOME_DO_CLIENTE = '[nome do cliente]';

export interface RascunhoDeConhecimento {
  tipo: TipoDeConhecimento;
  titulo: string;
  conteudo: string;
  palavrasChave: string[];
  avisos: string[];
}

const COM_ACENTO: Record<string, string> = {
  a: 'aáàâãä',
  e: 'eéèêë',
  i: 'iíìîï',
  o: 'oóòôõö',
  u: 'uúùûü',
  c: 'cç',
};

/** Partículas de nome que não identificam ninguém sozinhas. */
const PARTICULAS = new Set(['das', 'dos', 'del', 'van', 'von']);

/** "Maria José" acha "maria", "MARIA" e "Jose", palavra inteira. */
export function semNomeDoCliente(texto: string, nome: string | null): string {
  if (!nome) return texto;

  const partes = normalizar(nome)
    .split(' ')
    .filter((parte) => parte.length >= 3 && !PARTICULAS.has(parte));
  if (partes.length === 0) return texto;

  const alternativas = partes.map((parte) =>
    [...parte]
      .map((letra) => (COM_ACENTO[letra] ? `[${COM_ACENTO[letra]}]` : letra))
      .join(''),
  );
  const padrao = new RegExp(
    `(?<!\\p{L})(?:${alternativas.join('|')})(?!\\p{L})`,
    'giu',
  );

  // Nome e sobrenome seguidos viram uma marca só.
  return texto
    .replace(padrao, NOME_DO_CLIENTE)
    .replace(
      new RegExp(
        `${escapar(NOME_DO_CLIENTE)}(?:\\s+${escapar(NOME_DO_CLIENTE)})+`,
        'g',
      ),
      NOME_DO_CLIENTE,
    );
}

function escapar(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const limpo = (texto: string, nome: string | null) =>
  semNomeDoCliente(minimizar(texto), nome).replace(/\s+/g, ' ').trim();

export function rascunhoDaCorrecao(entrada: {
  pergunta: string | null;
  resposta: string;
  nomeDoCliente: string | null;
}): RascunhoDeConhecimento {
  const pergunta = limpo(entrada.pergunta ?? '', entrada.nomeDoCliente);
  const resposta = limpo(entrada.resposta, entrada.nomeDoCliente);

  const titulo =
    pergunta.length > TITULO_MAXIMO
      ? `${pergunta.slice(0, TITULO_MAXIMO - 1).trimEnd()}…`
      : pergunta;
  const conteudo = resposta.slice(0, CONTEUDO_MAXIMO);

  const avisos: string[] = [];
  if (/\[(?:nome do cliente|número|e-mail)\]/.test(`${titulo} ${conteudo}`)) {
    avisos.push(
      'Tiramos dados do cliente (nome, telefone ou e-mail). Troque as marcas entre colchetes pelo texto certo ou apague: o que fica aqui vale para todos os clientes.',
    );
  }
  if (!pergunta) {
    avisos.push('A mensagem do cliente não tinha texto: escreva a pergunta.');
  } else if (pergunta.length > TITULO_MAXIMO) {
    avisos.push(
      `A pergunta passou de ${TITULO_MAXIMO} caracteres e foi encurtada.`,
    );
  }
  if (resposta.length > CONTEUDO_MAXIMO) {
    avisos.push(
      `A resposta passou de ${CONTEUDO_MAXIMO} caracteres e foi cortada.`,
    );
  }

  return { tipo: 'PERGUNTA', titulo, conteudo, palavrasChave: [], avisos };
}
