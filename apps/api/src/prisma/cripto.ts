import { cifrar, decifrar, ehCifrado } from '../cripto/cripto';

/**
 * Cifragem transparente dos campos sensiveis (ETP15), no mesmo lugar em que o
 * escopo de tenant ja vive: uma extension do Prisma. O motivo e o mesmo da
 * Fase 3 — espalhar `cifrar()` por dez servicos garante que alguem esqueca em
 * um deles, e o campo esquecido e justamente o que vaza.
 *
 * Direcoes assimetricas de proposito:
 *   - **Escrita** e dirigida por modelo (o mapa abaixo). Precisa ser: `nome`
 *     existe tambem em `usuarios`, `dentistas`, `tags` e `campanhas`, onde e
 *     usado em ordenacao e chave unica — cifrar por nome de campo, sem olhar o
 *     modelo, quebraria essas consultas.
 *   - **Leitura** e dirigida pelo formato. O valor cifrado se identifica pelo
 *     prefixo `enc:v1:`, entao a volta so precisa varrer o resultado e abrir o
 *     que estiver marcado. Isso cobre de graca os relacionamentos aninhados
 *     (`include: { cliente: true }`), que um mapa por modelo nao alcancaria.
 */

/** Campos cifrados em repouso, por modelo do Prisma. */
export const CAMPOS_CIFRADOS: Record<string, readonly string[]> = {
  cliente: ['nome', 'email', 'tratamento', 'observacoes'],
  mensagem: ['texto'],
  // Historico de outra plataforma (Lote 10).
  mensagemImportada: ['texto', 'autor'],
  agendamento: ['procedimento', 'observacao'],
  // Token da Meta de cada empresa (Lote 8): credencial, nao dado pessoal, mas
  // quem le um dump do banco nao deve poder falar pelo numero do cliente.
  clinica: ['metaAccessToken'],
};

/**
 * Limite conhecido, herdado do mesmo desenho da extension de tenant: escrita
 * aninhada (`data: { mensagens: { create: ... } }`) nao e cifrada, porque a
 * relacao nao diz qual modelo esta do outro lado. Hoje nenhum servico escreve
 * assim — todos usam `create` de topo — e a decifragem, por ser guiada pelo
 * formato, continuaria funcionando de qualquer modo.
 */
const OPERACOES_COM_DATA = new Set([
  'create',
  'createMany',
  'createManyAndReturn',
  'update',
  'updateMany',
  'updateManyAndReturn',
  'upsert',
]);

type Args = Record<string, unknown>;

function normalizarModelo(modelo: string | undefined): string | undefined {
  if (!modelo) {
    return undefined;
  }

  return modelo.charAt(0).toLowerCase() + modelo.slice(1);
}

export function camposDoModelo(modelo: string | undefined): readonly string[] {
  const nome = normalizarModelo(modelo);

  return nome ? (CAMPOS_CIFRADOS[nome] ?? []) : [];
}

/**
 * Cifra os campos sensiveis de um objeto `data`. Aceita as duas formas que o
 * Prisma usa no update (`campo: valor` e `campo: { set: valor }`) e ignora
 * `null` — apagar um campo continua apagando, nao vira um `null` cifrado.
 */
function cifrarData(data: unknown, campos: readonly string[], chave: Buffer): unknown {
  if (Array.isArray(data)) {
    return data.map((item) => cifrarData(item, campos, chave));
  }

  if (data === null || typeof data !== 'object') {
    return data;
  }

  const original = data as Args;
  const copia: Args = { ...original };

  for (const campo of campos) {
    const valor = copia[campo];

    if (typeof valor === 'string') {
      copia[campo] = ehCifrado(valor) ? valor : cifrar(valor, chave);
      continue;
    }

    if (valor !== null && typeof valor === 'object' && 'set' in (valor as Args)) {
      const alvo = (valor as Args).set;

      if (typeof alvo === 'string') {
        copia[campo] = {
          ...(valor as Args),
          set: ehCifrado(alvo) ? alvo : cifrar(alvo, chave),
        };
      }
    }
  }

  return copia;
}

export function aplicarCifragem(
  operacao: string,
  args: unknown,
  campos: readonly string[],
  chave: Buffer,
): Args {
  const copia: Args = { ...((args ?? {}) as Args) };

  if (campos.length === 0 || !OPERACOES_COM_DATA.has(operacao)) {
    return copia;
  }

  if (operacao === 'upsert') {
    copia.create = cifrarData(copia.create, campos, chave);
    copia.update = cifrarData(copia.update, campos, chave);

    return copia;
  }

  copia.data = cifrarData(copia.data, campos, chave);

  return copia;
}

/**
 * Abre todo valor marcado como cifrado dentro do resultado, em qualquer
 * profundidade. Percorre apenas objetos simples e arrays: `Date`, `Decimal` e
 * `Buffer` sao devolvidos intactos, sem serem reconstruidos.
 */
export function decifrarResultado<T>(valor: T, chave: Buffer): T {
  if (typeof valor === 'string') {
    return (ehCifrado(valor) ? decifrar(valor, chave) : valor) as T;
  }

  if (Array.isArray(valor)) {
    return valor.map((item) => decifrarResultado(item, chave)) as T;
  }

  if (
    valor === null ||
    typeof valor !== 'object' ||
    valor instanceof Date ||
    Buffer.isBuffer(valor) ||
    // Decimal e outros objetos de valor do Prisma: reconstrui-los pela copia
    // perderia os metodos, e nenhum deles guarda texto cifrado.
    valor.constructor !== Object
  ) {
    return valor;
  }

  const copia: Args = {};

  for (const [chaveDoCampo, item] of Object.entries(valor as Args)) {
    copia[chaveDoCampo] = decifrarResultado(item, chave);
  }

  return copia as T;
}

/**
 * Extension pronta para encaixar em um cliente Prisma. Devolvida como objeto
 * simples (e nao aplicada aqui) para que o cliente escopado da Fase 3 possa
 * encadea-la sem inverter a ordem das duas: escopo primeiro, cifragem depois.
 */
export function extensaoCripto(chave: Buffer) {
  return {
    name: 'cripto-em-repouso',
    query: {
      $allModels: {
        async $allOperations({
          model,
          operation,
          args,
          query,
        }: {
          model?: string;
          operation: string;
          args: unknown;
          query: (args: unknown) => Promise<unknown>;
        }) {
          const campos = camposDoModelo(model);
          const resultado = await query(
            aplicarCifragem(operation, args, campos, chave),
          );

          return decifrarResultado(resultado, chave);
        },
      },
    },
  };
}
