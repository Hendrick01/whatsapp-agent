/**
 * Telefone de paciente fora dos logs (Lote 4, conferencia 8 da secao 5 do
 * comparativo; parte 8.6 do guia).
 *
 * A trilha de auditoria ja nao guarda valores, mas o log comum guardava o
 * telefone de cada mensagem recebida, e log vai para arquivo, para o
 * `docker logs` e para quem da suporte. O mascarado mantem o DDI, o DDD e os
 * dois ultimos digitos: basta para achar a conversa no painel sem expor o
 * numero.
 *
 * Nome de paciente nao vai para log em lugar nenhum do codigo; isso nao se
 * mascara por expressao regular, entao a regra e simplesmente nao logar.
 */

/** 10 a 15 digitos seguidos (E.164), com ou sem "+", fora de outra palavra. */
const TELEFONE = /(?<![\w.])\+?\d{10,15}(?![\w])/g;

export function mascararTelefone(telefone: string): string {
  const digitos = telefone.replace(/\D/g, '');

  if (digitos.length < 8) return '*'.repeat(digitos.length);

  return `${digitos.slice(0, 4)}${'*'.repeat(digitos.length - 6)}${digitos.slice(-2)}`;
}

/** Rede de seguranca do logger global: mascara todo numero com cara de telefone. */
export function mascararDadosDoLog(texto: string): string {
  return texto.replace(
    TELEFONE,
    (numero) => (numero.startsWith('+') ? '+' : '') + mascararTelefone(numero),
  );
}
