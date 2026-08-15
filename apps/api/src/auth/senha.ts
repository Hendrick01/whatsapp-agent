import * as bcrypt from 'bcryptjs';

const ROUNDS = 10;

/**
 * Hash usado quando o e-mail informado no login nao existe. Comparar contra ele
 * mantem o custo da resposta parecido com o de um usuario real, evitando que o
 * tempo de resposta revele quais e-mails estao cadastrados.
 */
const HASH_FALSO = bcrypt.hashSync('usuario-inexistente', ROUNDS);

export function gerarHashSenha(senha: string): Promise<string> {
  return bcrypt.hash(senha, ROUNDS);
}

export function conferirSenha(senha: string, hash: string): Promise<boolean> {
  return bcrypt.compare(senha, hash);
}

export async function consumirTempoDeHash(): Promise<void> {
  await bcrypt.compare('senha-qualquer', HASH_FALSO);
}
