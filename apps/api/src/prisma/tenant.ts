import { PrismaClient } from '@prisma/client';
import { extensaoCripto } from './cripto';

/**
 * Escopo multi-tenant por `clinica_id`.
 *
 * A decisao tomada na Fase 1 foi aplicar o filtro de tenant via extension do
 * Prisma, em vez de repetir `where: { clinicaId }` em cada consulta: um
 * esquecimento nesse `where` e exatamente o bug que vaza dados de uma clinica
 * para outra quando o produto virar SaaS.
 *
 * O filtro entra como `AND: [{ clinicaId }]` — e nao como um campo solto no
 * `where` — por dois motivos: `upsert` so aceita campos unicos no `where` (mais
 * combinadores AND/OR/NOT), e o AND nunca sobrescreve silenciosamente um filtro
 * que o chamador escreveu.
 *
 * Divisao de responsabilidade entre tipo e runtime, importante para entender o
 * uso: os tipos que o Prisma gera continuam exigindo `clinicaId` no `create`, e
 * nao ha como reescrever isso pela extension. Em vez de brigar com o tipo, o
 * combinado e:
 *   - `create` passa `clinicaId: autor.clinicaId` explicitamente — o compilador
 *     nao deixa esquecer, e a extension confere que e mesmo a clinica do escopo;
 *   - leituras, updates e deletes nao precisam (nem devem) escrever o filtro: a
 *     extension o injeta, e e justamente ali que o esquecimento vazaria dados.
 *
 * Limites conhecidos (validos para qualquer abordagem desse tipo, entao ficam
 * documentados em vez de escondidos):
 *   - escritas aninhadas (`data: { conversas: { create: ... } }`) nao recebem o
 *     `clinicaId` automaticamente; o Prisma herda o vinculo do pai, mas o campo
 *     precisa ser passado a mao;
 *   - `$queryRaw` / `$executeRaw` passam por fora da extension;
 *   - `upsert` cujo `where` nao alcance o registro da clinica cai no `create` e
 *     pode falhar com violacao de unique (P2002). Falhar e o comportamento
 *     desejado: melhor um erro do que escrever no registro de outra clinica.
 */

/** Modelos que carregam a coluna `clinica_id`. */
export const MODELOS_POR_CLINICA = [
  'usuario',
  'cliente',
  'conversa',
  'mensagem',
  'dentista',
  'tag',
  'clienteTag',
  'agendamento',
  'campanha',
  'templateMensagem',
  'webhookEvento',
  'logAuditoria',
  'acessoManutencao',
  'respostaRapida',
  'roteiroVersao',
  'sugestaoDoAssistente',
  'unidade',
  'conhecimento',
  'ensinamento',
  'importacao',
  'mensagemImportada',
] as const;

const MODELOS = new Set<string>(MODELOS_POR_CLINICA);

const OPERACOES_COM_WHERE = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'update',
  'updateMany',
  'updateManyAndReturn',
  'delete',
  'deleteMany',
  'upsert',
  'count',
  'aggregate',
  'groupBy',
]);

/**
 * Indica bug de programacao, nao erro do usuario: alguem tentou operar sobre
 * outra clinica usando um cliente escopado.
 */
export class ErroDeEscopoDeClinica extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'ErroDeEscopoDeClinica';
  }
}

type Args = Record<string, unknown>;

/** Nome do modelo como o Prisma entrega ("Cliente") vs. como acessamos ("cliente"). */
function normalizarModelo(modelo: string | undefined): string | undefined {
  if (!modelo) {
    return undefined;
  }
  return modelo.charAt(0).toLowerCase() + modelo.slice(1);
}

export function ehModeloPorClinica(modelo: string | undefined): boolean {
  const nome = normalizarModelo(modelo);
  return nome !== undefined && MODELOS.has(nome);
}

function adicionarFiltro(where: unknown, clinicaId: string): Args {
  const base = (where ?? {}) as Args;
  const andAtual = base.AND;
  const and = Array.isArray(andAtual)
    ? [...(andAtual as unknown[])]
    : andAtual === undefined
      ? []
      : [andAtual];

  return { ...base, AND: [...and, { clinicaId }] };
}

/** Usado em `create`: o `clinicaId` vem do token, nunca do corpo da requisicao. */
function fixarClinica(data: unknown, clinicaId: string): Args {
  const base = (data ?? {}) as Args;

  if (base.clinica !== undefined) {
    throw new ErroDeEscopoDeClinica(
      'Use o campo `clinicaId` em vez da relacao `clinica` em um cliente escopado por clinica',
    );
  }

  garantirMesmaClinica(base.clinicaId, clinicaId);

  return { ...base, clinicaId };
}

/** Usado em `update`: impede mover um registro para outra clinica. */
function proibirTrocaDeClinica(data: unknown, clinicaId: string): unknown {
  if (data === null || typeof data !== 'object') {
    return data;
  }

  const base = data as Args;

  if (base.clinicaId === undefined) {
    return base;
  }

  // O Prisma aceita tanto `clinicaId: x` quanto `clinicaId: { set: x }`.
  const valor =
    typeof base.clinicaId === 'object' && base.clinicaId !== null
      ? (base.clinicaId as Args).set
      : base.clinicaId;

  garantirMesmaClinica(valor, clinicaId);

  return base;
}

function garantirMesmaClinica(valor: unknown, clinicaId: string): void {
  if (valor !== undefined && valor !== clinicaId) {
    throw new ErroDeEscopoDeClinica(
      `Operacao escopada na clinica ${clinicaId} tentou usar clinicaId ${String(valor)}`,
    );
  }
}

/**
 * Reescreve os argumentos de uma operacao aplicando o escopo da clinica.
 * Exportada para ser testada isoladamente, sem precisar de banco.
 */
export function aplicarEscopoDeClinica(
  operacao: string,
  args: unknown,
  clinicaId: string,
): Args {
  const escopado: Args = { ...((args ?? {}) as Args) };

  if (OPERACOES_COM_WHERE.has(operacao)) {
    escopado.where = adicionarFiltro(escopado.where, clinicaId);
  }

  switch (operacao) {
    case 'create':
      escopado.data = fixarClinica(escopado.data, clinicaId);
      break;

    case 'createMany':
    case 'createManyAndReturn':
      escopado.data = Array.isArray(escopado.data)
        ? escopado.data.map((item) => fixarClinica(item, clinicaId))
        : fixarClinica(escopado.data, clinicaId);
      break;

    case 'update':
    case 'updateMany':
    case 'updateManyAndReturn':
      escopado.data = proibirTrocaDeClinica(escopado.data, clinicaId);
      break;

    case 'upsert':
      escopado.create = fixarClinica(escopado.create, clinicaId);
      escopado.update = proibirTrocaDeClinica(escopado.update, clinicaId);
      break;
  }

  return escopado;
}

/**
 * Devolve um cliente Prisma em que toda operacao sobre os modelos de
 * `MODELOS_POR_CLINICA` fica restrita a clinica informada e os campos sensiveis
 * da ETP15 vao e voltam cifrados.
 *
 * A ordem do encadeamento importa: o escopo entra primeiro e a cifragem por
 * ultimo, entao a cifragem e a extension mais externa — ela cifra o `data`
 * antes de o escopo acrescentar o `clinicaId` e decifra o resultado depois que
 * o escopo ja filtrou. As duas mexem em partes diferentes dos argumentos, mas
 * fixar a ordem evita depender disso.
 */
export function escoparPorClinica(
  base: PrismaClient,
  clinicaId: string,
  chaveDeCripto: Buffer,
) {
  if (!clinicaId) {
    throw new ErroDeEscopoDeClinica('clinicaId e obrigatorio para escopar o Prisma');
  }

  return base
    .$extends({
      name: 'escopo-clinica',
      query: {
        $allModels: {
          $allOperations({ model, operation, args, query }) {
            if (!ehModeloPorClinica(model)) {
              return query(args);
            }

            return query(aplicarEscopoDeClinica(operation, args, clinicaId));
          },
        },
      },
    })
    .$extends(extensaoCripto(chaveDeCripto));
}

export type PrismaEscopado = ReturnType<typeof escoparPorClinica>;

/**
 * Cliente para as varreduras de manutencao, que rodam para **todas** as
 * clinicas: cifragem sim, escopo de clinica nao.
 *
 * Existe porque as varreduras periodicas (auto-liberacao da fila na ETP8,
 * automacoes da ETP14) precisam procurar em todos os tenants de uma vez, o que
 * o cliente escopado por definicao nao faz — e ate aqui elas usavam o
 * `PrismaClient` cru, sem nenhuma das duas extensions. Consequencia: os campos
 * cifrados da ETP15 voltavam como `enc:v1:...`, e o `nome` do paciente lido
 * assim ia parar em parametro de template pago e em evento de socket.
 *
 * O que este cliente NAO faz continua sendo responsabilidade de quem chama:
 * ele nao filtra por `clinica_id`. Toda consulta feita por aqui tem de ser de
 * manutencao, ler o `clinicaId` de cada linha e usar `paraClinica()` para
 * qualquer **escrita** — e o que as varreduras ja fazem.
 */
export function paraManutencao(base: PrismaClient, chaveDeCripto: Buffer) {
  return base.$extends(extensaoCripto(chaveDeCripto));
}

export type PrismaDeManutencao = ReturnType<typeof paraManutencao>;
