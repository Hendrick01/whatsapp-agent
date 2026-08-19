/**
 * Politica de retencao da ETP15, em funcoes puras.
 *
 * A etapa pede "por quanto tempo os dados ficam guardados". A resposta que esta
 * fase implementa tem tres prazos, porque tratar todo mundo igual erraria nos
 * dois sentidos:
 *
 *   - **Lead que nunca compareceu** (24 meses sem interacao): virou registro de
 *     marketing, nao de atendimento. Guardar o telefone de quem pediu um orcamento
 *     ha dois anos e nunca voltou nao serve a ninguem.
 *   - **Paciente que ja foi atendido** (60 meses): existe historico clinico e
 *     obrigacao de guarda; o prazo maior e deliberado.
 *   - **Quem recusou o consentimento** (30 dias): nao ha base legal para manter o
 *     cadastro. Os 30 dias existem so para a conversa nao recomecar do zero se a
 *     pessoa escrever de novo na semana seguinte.
 *
 * O que a politica faz nao e apagar a linha, e **anonimizar**: os dados pessoais
 * somem, a linha vazia fica. Apagar de vez reescreveria as metricas da ETP12
 * para tras — "quantos leads chegaram em marco de 2026" mudaria de valor a cada
 * varredura, o que torna o dashboard inutil para comparar periodos.
 */

export interface PrazosDeRetencao {
  leadMeses: number;
  pacienteMeses: number;
  recusaDias: number;
}

export interface CortesDeRetencao {
  /** Sem interacao antes desta data, o lead sem comparecimento e anonimizado. */
  lead: Date;
  /** Idem para quem ja compareceu alguma vez. */
  paciente: Date;
  /** Recusa de consentimento anterior a esta data e anonimizada. */
  recusa: Date;
}

export function subtrairMeses(referencia: Date, meses: number): Date {
  const data = new Date(referencia);
  data.setMonth(data.getMonth() - meses);

  return data;
}

export function subtrairDias(referencia: Date, dias: number): Date {
  const data = new Date(referencia);
  data.setDate(data.getDate() - dias);

  return data;
}

export function cortesDeRetencao(
  agora: Date,
  prazos: PrazosDeRetencao,
): CortesDeRetencao {
  return {
    lead: subtrairMeses(agora, prazos.leadMeses),
    paciente: subtrairMeses(agora, prazos.pacienteMeses),
    recusa: subtrairDias(agora, prazos.recusaDias),
  };
}

/**
 * Telefone que substitui o real. Mantem o DDD porque a metrica "leads por
 * cidade" da ETP12 o usa para estimar a regiao, e um DDD sozinho nao identifica
 * ninguem. O resto vira um sufixo aleatorio, que so precisa ser unico dentro da
 * clinica (a coluna tem unique por `clinica_id + telefone`).
 */
export function telefoneAnonimo(telefoneOriginal: string, sufixo: string): string {
  const digitos = telefoneOriginal.replace(/\D/g, '');
  // E.164 do Brasil: 55 + DDD + numero. Guardamos so o pais e o DDD.
  const prefixo = digitos.slice(0, 4) || '55';

  return `${prefixo}${sufixo}`;
}
