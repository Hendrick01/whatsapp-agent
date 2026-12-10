/**
 * Quem responde pelos dados dos clientes de uma empresa (Lote 11).
 *
 * Para a LGPD, cada empresa e a controladora dos dados dos proprios clientes;
 * a plataforma e a operadora (`OPERADOR_*` no .env, na politica de
 * privacidade publica). A resposta ao titular precisa dizer quem e o
 * controlador e como falar com o encarregado (art. 9, III e IV, e art. 41,
 * par. 1), e ate aqui o sistema so sabia o nome fantasia.
 */

export interface ControladorDaEmpresa {
  razaoSocial: string | null;
  /** CPF ou CNPJ ja formatado; CNPJ pode ser alfanumerico (desde jul/2026). */
  documento: string | null;
  encarregadoNome: string | null;
  /** E-mail ou telefone para pedidos sobre dados pessoais. */
  contato: string | null;
  /** O que falta para a resposta ao titular sair completa, em palavras. */
  faltando: string[];
}

export interface ColunasDoControlador {
  razaoSocial: string | null;
  documento: string | null;
  encarregadoNome: string | null;
  privacidadeContato: string | null;
}

/** Tira pontuacao e espacos; CNPJ alfanumerico vai em maiusculas. */
export function normalizarDocumento(valor: string): string {
  return valor.toUpperCase().replace(/[\s./-]/g, '');
}

/**
 * Digito verificador do CPF e do CNPJ. No CNPJ alfanumerico (IN RFB
 * 2.229/2024) cada caractere vale o codigo ASCII menos 48, o que da 0 a 9 para
 * os digitos: o mesmo calculo serve aos dois formatos de CNPJ.
 */
function digito(base: string, pesos: number[]): number {
  const soma = [...base].reduce(
    (total, caractere, i) => total + (caractere.charCodeAt(0) - 48) * pesos[i],
    0,
  );
  const resto = soma % 11;

  return resto < 2 ? 0 : 11 - resto;
}

function cpfValido(cpf: string): boolean {
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1+$/.test(cpf)) {
    return false;
  }

  const primeiro = digito(cpf.slice(0, 9), [10, 9, 8, 7, 6, 5, 4, 3, 2]);
  const segundo = digito(cpf.slice(0, 9) + primeiro, [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);

  return cpf.slice(9) === `${primeiro}${segundo}`;
}

const PESOS_CNPJ = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

function cnpjValido(cnpj: string): boolean {
  if (!/^[0-9A-Z]{12}\d{2}$/.test(cnpj) || /^(.)\1+$/.test(cnpj)) {
    return false;
  }

  const primeiro = digito(cnpj.slice(0, 12), PESOS_CNPJ);
  const segundo = digito(cnpj.slice(0, 12) + primeiro, [6, ...PESOS_CNPJ]);

  return cnpj.slice(12) === `${primeiro}${segundo}`;
}

/** CPF (profissional autonomo) ou CNPJ, numerico ou alfanumerico. */
export function documentoValido(valor: string): boolean {
  const documento = normalizarDocumento(valor);

  return documento.length === 11 ? cpfValido(documento) : cnpjValido(documento);
}

export function formatarDocumento(documento: string): string {
  if (documento.length === 11) {
    return documento.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  }

  return documento.replace(
    /^(\w{2})(\w{3})(\w{3})(\w{4})(\d{2})$/,
    '$1.$2.$3/$4-$5',
  );
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** E-mail, ou telefone com DDD (10 a 13 digitos, com ou sem +55 e mascara). */
export function contatoValido(valor: string): boolean {
  const texto = valor.trim();

  if (texto.includes('@')) {
    return EMAIL.test(texto);
  }

  if (!/^[\d\s()+.-]+$/.test(texto)) {
    return false;
  }

  const digitos = texto.replace(/\D/g, '');

  return digitos.length >= 10 && digitos.length <= 13;
}

const vazio = (valor: string | null): boolean => !valor?.trim();

export function controladorDa(colunas: ColunasDoControlador): ControladorDaEmpresa {
  const faltando: string[] = [];

  if (vazio(colunas.razaoSocial)) faltando.push('razão social');
  if (vazio(colunas.documento)) faltando.push('CPF ou CNPJ');
  if (vazio(colunas.encarregadoNome)) faltando.push('encarregado');
  if (vazio(colunas.privacidadeContato)) faltando.push('contato para pedidos de dados');

  return {
    razaoSocial: colunas.razaoSocial,
    documento: colunas.documento ? formatarDocumento(colunas.documento) : null,
    encarregadoNome: colunas.encarregadoNome,
    contato: colunas.privacidadeContato,
    faltando,
  };
}
