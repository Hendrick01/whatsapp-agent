/**
 * Cidade de referencia de cada DDD, para o "leads por cidade" da ETP12.
 *
 * O schema nao tinha cidade nenhuma e a triagem da ETP11 nao pergunta — uma
 * pergunta a mais no bot custa abandono de lead por um dado que o atendente
 * anota na conversa. Entao a metrica usa `clientes.cidade` quando alguem
 * preencheu e cai no DDD quando ninguem preencheu.
 *
 * O DDD e uma aproximacao honesta: cobre uma regiao, nao um municipio, e um
 * celular acompanha o dono quando ele muda de cidade. Por isso a metrica devolve
 * separado quantos daquela linha vieram de estimativa.
 */
export const CIDADE_POR_DDD: Record<string, string> = {
  '11': 'São Paulo',
  '12': 'São José dos Campos',
  '13': 'Santos',
  '14': 'Bauru',
  '15': 'Sorocaba',
  '16': 'Ribeirão Preto',
  '17': 'São José do Rio Preto',
  '18': 'Presidente Prudente',
  '19': 'Campinas',
  '21': 'Rio de Janeiro',
  '22': 'Campos dos Goytacazes',
  '24': 'Volta Redonda',
  '27': 'Vitória',
  '28': 'Cachoeiro de Itapemirim',
  '31': 'Belo Horizonte',
  '32': 'Juiz de Fora',
  '33': 'Governador Valadares',
  '34': 'Uberlândia',
  '35': 'Poços de Caldas',
  '37': 'Divinópolis',
  '38': 'Montes Claros',
  '41': 'Curitiba',
  '42': 'Ponta Grossa',
  '43': 'Londrina',
  '44': 'Maringá',
  '45': 'Foz do Iguaçu',
  '46': 'Francisco Beltrão',
  '47': 'Joinville',
  '48': 'Florianópolis',
  '49': 'Chapecó',
  '51': 'Porto Alegre',
  '53': 'Pelotas',
  '54': 'Caxias do Sul',
  '55': 'Santa Maria',
  '61': 'Brasília',
  '62': 'Goiânia',
  '63': 'Palmas',
  '64': 'Rio Verde',
  '65': 'Cuiabá',
  '66': 'Rondonópolis',
  '67': 'Campo Grande',
  '68': 'Rio Branco',
  '69': 'Porto Velho',
  '71': 'Salvador',
  '73': 'Itabuna',
  '74': 'Juazeiro',
  '75': 'Feira de Santana',
  '77': 'Barreiras',
  '79': 'Aracaju',
  '81': 'Recife',
  '82': 'Maceió',
  '83': 'João Pessoa',
  '84': 'Natal',
  '85': 'Fortaleza',
  '86': 'Teresina',
  '87': 'Petrolina',
  '88': 'Juazeiro do Norte',
  '89': 'Picos',
  '91': 'Belém',
  '92': 'Manaus',
  '93': 'Santarém',
  '94': 'Marabá',
  '95': 'Boa Vista',
  '96': 'Macapá',
  '97': 'Coari',
  '98': 'São Luís',
  '99': 'Imperatriz',
};

/**
 * Cidade estimada pelo telefone no formato da Meta (E.164 sem "+").
 * Numero de fora do Brasil devolve null: chutar cidade nesse caso seria inventar.
 */
export function cidadePeloTelefone(telefone: string): string | null {
  const digitos = telefone.replace(/\D/g, '');

  if (!digitos.startsWith('55') || digitos.length < 10) {
    return null;
  }

  return CIDADE_POR_DDD[digitos.slice(2, 4)] ?? null;
}
