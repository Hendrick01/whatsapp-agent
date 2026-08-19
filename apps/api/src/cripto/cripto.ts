import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

/**
 * Criptografia de dados sensiveis em repouso (ETP15).
 *
 * A clinica lida com dado de saude, e a LGPD trata isso como dado sensivel: um
 * dump do Postgres nao pode devolver o que o paciente contou. O que esta fase
 * cifra sao os campos livres — nome, e-mail, tratamento, observacoes e o texto
 * das mensagens. O telefone fica em claro de proposito: e a chave unica por onde
 * o webhook da Fase 4 encontra o paciente e a base da estimativa de cidade por
 * DDD da Fase 13; cifra-lo exigiria uma coluna de hash paralela e reescrever as
 * duas fases (anotado como candidato ao SaaS).
 *
 * Formato: `enc:v1:<iv>.<tag>.<texto cifrado>`, tudo em base64url.
 *   - AES-256-GCM, que autentica junto com cifrar: adulterar o banco quebra a
 *     leitura em vez de devolver lixo silencioso.
 *   - IV aleatorio de 12 bytes por valor (o tamanho nativo do GCM). Cifrar o
 *     mesmo nome duas vezes da resultados diferentes, o que impede deduzir quem
 *     e quem comparando linhas.
 *   - O prefixo com versao torna o valor auto-descritivo: dado gravado antes
 *     desta fase continua legivel (fica como esta), e uma futura troca de
 *     algoritmo pode conviver com `v1` sem migracao de dados de uma vez so.
 */

export const PREFIXO_CIFRADO = 'enc:v1:';

const ALGORITMO = 'aes-256-gcm';
const TAMANHO_IV = 12;
const TAMANHO_TAG = 16;
export const TAMANHO_CHAVE = 32;

/** Erro de configuracao, nao de usuario: a chave nao serve para AES-256. */
export class ErroDeChaveDeCripto extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'ErroDeChaveDeCripto';
  }
}

/** Erro ao abrir um valor cifrado: chave trocada ou banco adulterado. */
export class ErroDeDecifragem extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'ErroDeDecifragem';
  }
}

/**
 * Le a chave de `CRIPTO_CHAVE`. Aceita 32 bytes em base64 ou hex e recusa
 * qualquer outra coisa: derivar uma chave de senha curta daria a impressao de
 * seguranca sem a entropia correspondente. A mensagem de erro ensina a gerar.
 */
export function lerChave(valor: string): Buffer {
  const bruto = valor.trim();

  if (!bruto) {
    throw new ErroDeChaveDeCripto(
      'CRIPTO_CHAVE nao configurada. Gere uma com: openssl rand -base64 32',
    );
  }

  const candidatos = /^[0-9a-fA-F]{64}$/.test(bruto)
    ? [Buffer.from(bruto, 'hex')]
    : [Buffer.from(bruto, 'base64'), Buffer.from(bruto, 'base64url')];

  const chave = candidatos.find((buffer) => buffer.length === TAMANHO_CHAVE);

  if (!chave) {
    throw new ErroDeChaveDeCripto(
      `CRIPTO_CHAVE precisa ter ${TAMANHO_CHAVE} bytes em base64 ou hex. ` +
        'Gere uma com: openssl rand -base64 32',
    );
  }

  return chave;
}

export function ehCifrado(valor: unknown): valor is string {
  return typeof valor === 'string' && valor.startsWith(PREFIXO_CIFRADO);
}

export function cifrar(texto: string, chave: Buffer): string {
  const iv = randomBytes(TAMANHO_IV);
  const cipher = createCipheriv(ALGORITMO, chave, iv);
  const cifrado = Buffer.concat([
    cipher.update(texto, 'utf8'),
    cipher.final(),
  ]);

  return [
    PREFIXO_CIFRADO + iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    cifrado.toString('base64url'),
  ].join('.');
}

/**
 * Devolve o texto em claro. Valor sem o prefixo volta como veio: e linha
 * gravada antes desta fase, e recusa-la deixaria o painel sem historico.
 */
export function decifrar(valor: string, chave: Buffer): string {
  if (!ehCifrado(valor)) {
    return valor;
  }

  const partes = valor.slice(PREFIXO_CIFRADO.length).split('.');

  if (partes.length !== 3) {
    throw new ErroDeDecifragem('Valor cifrado com formato inesperado');
  }

  const [ivB64, tagB64, dadosB64] = partes;
  const iv = Buffer.from(ivB64, 'base64url');
  const tag = Buffer.from(tagB64, 'base64url');

  if (iv.length !== TAMANHO_IV || tag.length !== TAMANHO_TAG) {
    throw new ErroDeDecifragem('Valor cifrado com IV ou tag de tamanho invalido');
  }

  try {
    const decipher = createDecipheriv(ALGORITMO, chave, iv);
    decipher.setAuthTag(tag);

    return Buffer.concat([
      decipher.update(Buffer.from(dadosB64, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    // Nao repassamos o erro do node: ele nao diz nada util e o que importa e a
    // causa provavel (chave trocada ou registro adulterado).
    throw new ErroDeDecifragem(
      'Nao foi possivel decifrar o valor: chave incorreta ou dado adulterado',
    );
  }
}

/**
 * Comparacao de segredos em tempo constante. Usada pelo 2FA (codigos de
 * recuperacao) e por qualquer comparacao de hash que nao passe pelo bcrypt.
 */
export function comparaSegredos(a: string, b: string): boolean {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);

  if (bufferA.length !== bufferB.length) {
    return false;
  }

  return timingSafeEqual(bufferA, bufferB);
}
