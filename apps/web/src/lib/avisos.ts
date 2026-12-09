/**
 * Decisao do que vira aviso (ETP13), separada do React de proposito: e a regra
 * que diz quando o atendente e interrompido, e regra assim merece teste direto.
 *
 * O criterio: so interrompe quem pode agir. Conversa em triagem com o bot nao
 * avisa ninguem — o bot esta atendendo, e beep a cada resposta da triagem
 * treinaria a equipe a ignorar o som. Mensagem em conversa de outro atendente
 * tambem nao avisa: atualiza contador e fica quieta.
 */

export type TipoDeAviso = 'FILA' | 'MINHA_CONVERSA' | 'TRANSFERIDA' | 'ALERTA';

export interface Aviso {
  tipo: TipoDeAviso;
  titulo: string;
  corpo: string;
  /** Agrupa avisos da mesma conversa na bandeja do sistema. */
  tag: string;
  conversaId?: string;
}

/** Eventos do servidor que podem virar aviso. */
export const EVENTOS_DE_AVISO = [
  'atendimento:mensagem',
  'fila:conversa-liberada',
  'fila:conversa-transferida',
  'automacao:alerta',
];

interface PayloadMensagem {
  conversaId?: string;
  nome?: string | null;
  telefone?: string;
  texto?: string | null;
  tipoMensagem?: string;
  statusConversa?: string;
  atendenteId?: string | null;
  novoCliente?: boolean;
}

interface PayloadFila {
  conversaId?: string;
  nome?: string | null;
  motivo?: string;
  paraAtendenteId?: string | null;
}

interface PayloadAlerta {
  conversaId?: string;
  clienteId?: string;
  regra?: string;
  paciente?: string;
  esperaMin?: number;
}

const LIMITE_DO_CORPO = 120;

export function decidirAviso(
  evento: string,
  payload: unknown,
  usuarioId: string,
  /** Papel de quem esta logado: o segundo degrau do alerta e so da supervisao. */
  papel?: string,
): Aviso | null {
  if (!payload || typeof payload !== 'object') return null;

  switch (evento) {
    case 'atendimento:mensagem':
      return daMensagem(payload as PayloadMensagem, usuarioId);
    case 'fila:conversa-liberada':
      return daLiberacao(payload as PayloadFila);
    case 'fila:conversa-transferida':
      return daTransferencia(payload as PayloadFila, usuarioId);
    case 'automacao:alerta':
      return doAlerta(payload as PayloadAlerta, papel);
    default:
      return null;
  }
}

function daMensagem(payload: PayloadMensagem, usuarioId: string): Aviso | null {
  const quem = identificar(payload.nome, payload.telefone);
  const conversaId = payload.conversaId;

  if (payload.atendenteId && payload.atendenteId === usuarioId) {
    return {
      tipo: 'MINHA_CONVERSA',
      titulo: `Nova mensagem de ${quem}`,
      corpo: previa(payload.texto, payload.tipoMensagem),
      tag: `conversa:${conversaId ?? quem}`,
      conversaId,
    };
  }

  // Conversa esperando na fila: qualquer atendente pode assumir, entao o aviso e
  // de todo mundo. E o "quando chegar uma nova conversa" da ETP13.
  if (payload.statusConversa === 'AGUARDANDO' && !payload.atendenteId) {
    return {
      tipo: 'FILA',
      titulo: payload.novoCliente
        ? 'Novo paciente na fila'
        : 'Paciente aguardando na fila',
      corpo: `${quem} · ${previa(payload.texto, payload.tipoMensagem)}`,
      tag: `fila:${conversaId ?? quem}`,
      conversaId,
    };
  }

  return null;
}

function daLiberacao(payload: PayloadFila): Aviso {
  const quem = identificar(payload.nome, undefined);

  return {
    tipo: 'FILA',
    titulo: 'Conversa devolvida à fila',
    corpo:
      payload.motivo === 'inatividade'
        ? `${quem} ficou sem resposta e voltou para a fila`
        : `${quem} voltou para a fila`,
    tag: `fila:${payload.conversaId ?? quem}`,
    conversaId: payload.conversaId,
  };
}

function daTransferencia(
  payload: PayloadFila,
  usuarioId: string,
): Aviso | null {
  // Transferencia so interessa a quem recebeu; para os outros e ruido.
  if (!payload.paraAtendenteId || payload.paraAtendenteId !== usuarioId) {
    return null;
  }

  return {
    tipo: 'TRANSFERIDA',
    titulo: 'Conversa transferida para você',
    corpo: 'A supervisão passou um atendimento para a sua fila',
    tag: `conversa:${payload.conversaId ?? 'transferida'}`,
    conversaId: payload.conversaId,
  };
}

/**
 * Aviso de espera em dois degraus (Lote 2): o primeiro e de toda a equipe; o
 * segundo, quando nem isso resolveu, so de quem supervisiona — avisar todo
 * mundo de novo seria repetir o alarme que ja foi ignorado.
 */
function doAlerta(payload: PayloadAlerta, papel?: string): Aviso | null {
  if (payload.regra === 'RETOMAR_ORCAMENTO') return doOrcamento(payload);

  const supervisao = payload.regra === 'AVISO_SUPERVISAO';

  if (payload.regra !== 'AVISO_SEM_RESPOSTA' && !supervisao) return null;
  if (supervisao && papel !== 'ADMIN' && papel !== 'SUPERVISOR') return null;

  const quem = payload.paciente?.trim() || 'Um paciente';

  return {
    tipo: 'ALERTA',
    titulo: supervisao
      ? 'Supervisão: paciente ainda sem resposta'
      : 'Paciente esperando sem resposta',
    corpo: `${quem} está esperando há ${payload.esperaMin ?? 0} minutos de expediente`,
    tag: `alerta:${payload.conversaId ?? quem}`,
    conversaId: payload.conversaId,
  };
}

/** Dia combinado para retomar um orçamento (Lote 2): vale para toda a equipe. */
function doOrcamento(payload: PayloadAlerta): Aviso {
  const quem = payload.paciente?.trim() || 'Um paciente';

  return {
    tipo: 'ALERTA',
    titulo: 'Orçamento para retomar hoje',
    corpo: `${quem}: dia combinado para retomar o contato`,
    tag: `orcamento:${payload.clienteId ?? quem}`,
    conversaId: payload.conversaId,
  };
}

function identificar(
  nome: string | null | undefined,
  telefone: string | undefined,
): string {
  return nome?.trim() || telefone || 'Paciente';
}

/** Mensagem sem texto (audio, imagem, documento) precisa de um resumo proprio. */
function previa(texto: string | null | undefined, tipo?: string): string {
  const limpo = texto?.trim();

  if (limpo) {
    return limpo.length > LIMITE_DO_CORPO
      ? `${limpo.slice(0, LIMITE_DO_CORPO - 1)}…`
      : limpo;
  }

  switch (tipo) {
    case 'IMAGEM':
      return 'Enviou uma imagem';
    case 'AUDIO':
      return 'Enviou um áudio';
    case 'VIDEO':
      return 'Enviou um vídeo';
    case 'DOCUMENTO':
      return 'Enviou um documento';
    case 'LOCALIZACAO':
      return 'Enviou uma localização';
    default:
      return 'Enviou uma mensagem';
  }
}
