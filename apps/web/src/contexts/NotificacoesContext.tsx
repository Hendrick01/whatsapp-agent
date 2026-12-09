import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { obterResumoDeAvisos } from '../lib/api';
import { decidirAviso, EVENTOS_DE_AVISO, type Aviso } from '../lib/avisos';
import {
  mostrarNotificacao,
  pedirPermissao,
  permissaoAtual,
  type PermissaoPush,
} from '../lib/notificacaoDoNavegador';
import { destravarSom, tocarAviso } from '../lib/som';
import type { ResumoDeAvisos } from '../types';
import { useEventoRealtime } from './RealtimeContext';

const CHAVE_SOM = 'whatsapp-agent:som';
const TITULO = 'Agente de WhatsApp';

/**
 * Dois avisos seguidos nao tocam duas vezes: quando o paciente manda tres
 * mensagens em sequencia o painel viraria metralhadora, e o segundo beep nao
 * informa nada que o primeiro ja nao tenha informado.
 */
const INTERVALO_MINIMO_DO_SOM_MS = 3000;

const RESUMO_VAZIO: ResumoDeAvisos = {
  naFila: 0,
  sugeridasParaMim: 0,
  minhasConversas: 0,
  minhasNaoLidas: 0,
  pendentes: 0,
};

interface NotificacoesValor {
  resumo: ResumoDeAvisos;
  somLigado: boolean;
  alternarSom: () => void;
  permissaoPush: PermissaoPush;
  pedirPush: () => Promise<void>;
  /** Ultimo aviso gerado, para a faixa que aparece dentro do painel. */
  ultimoAviso: Aviso | null;
  descartarAviso: () => void;
  recarregarResumo: () => void;
}

const NotificacoesContext = createContext<NotificacoesValor | null>(null);

/**
 * Notificacoes do painel (ETP13).
 *
 * Os eventos ja chegavam pelo socket desde a Fase 5; o que falta e transformar o
 * que importa em aviso que o atendente percebe sem estar olhando a tela. Fica
 * num provider porque os contadores valem em qualquer aba — inclusive no Kanban
 * e na Agenda, onde o painel de conversas nem esta montado.
 */
export function NotificacoesProvider({
  usuarioId,
  papel,
  ativo,
  children,
}: {
  usuarioId: string;
  /** Decide quem recebe o segundo degrau do alerta de espera (Lote 2). */
  papel?: string;
  /** Dentista fica de fora: nao entra na fila nem responde no WhatsApp. */
  ativo: boolean;
  children: ReactNode;
}) {
  const [resumo, setResumo] = useState<ResumoDeAvisos>(RESUMO_VAZIO);
  const [somLigado, setSomLigado] = useState(
    () => localStorage.getItem(CHAVE_SOM) !== 'desligado',
  );
  const [permissaoPush, setPermissaoPush] = useState<PermissaoPush>(() =>
    permissaoAtual(),
  );
  const [ultimoAviso, setUltimoAviso] = useState<Aviso | null>(null);

  const somLigadoRef = useRef(somLigado);
  somLigadoRef.current = somLigado;
  const ultimoSomEm = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const carregar = useCallback(async () => {
    if (!ativo) return;

    try {
      setResumo(await obterResumoDeAvisos());
    } catch {
      // Contador desatualizado nao pode quebrar o painel; a proxima leitura
      // corrige.
    }
  }, [ativo]);

  const recarregarResumo = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);

    timer.current = setTimeout(() => void carregar(), 300);
  }, [carregar]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  // Qualquer movimento no atendimento mexe nos contadores, inclusive o que nao
  // vira aviso: abrir uma conversa zera nao lidas, assumir tira da fila.
  useEventoRealtime(
    [
      ...EVENTOS_DE_AVISO,
      'atendimento:mensagem-enviada',
      'conversa:lida',
      'fila:conversa-assumida',
    ],
    useCallback(() => recarregarResumo(), [recarregarResumo]),
  );

  const anunciar = useCallback((aviso: Aviso) => {
    setUltimoAviso(aviso);

    if (somLigadoRef.current) {
      const agora = Date.now();

      if (agora - ultimoSomEm.current > INTERVALO_MINIMO_DO_SOM_MS) {
        ultimoSomEm.current = agora;
        void tocarAviso();
      }
    }

    // Push so quando a aba nao esta a vista: com o painel aberto na frente, o
    // som e o contador ja avisaram, e uma caixa do sistema por cima seria ruido.
    if (document.hidden) {
      mostrarNotificacao(aviso);
    }
  }, []);

  const reagir = useCallback(
    (evento: string, payload: unknown) => {
      if (!ativo) return;

      const aviso = decidirAviso(evento, payload, usuarioId, papel);

      if (aviso) anunciar(aviso);
    },
    [ativo, usuarioId, papel, anunciar],
  );

  // Cada evento entra com o proprio nome para a decisao saber de onde veio.
  useEventoRealtime(
    'atendimento:mensagem',
    useCallback((p: unknown) => reagir('atendimento:mensagem', p), [reagir]),
  );
  useEventoRealtime(
    'fila:conversa-liberada',
    useCallback((p: unknown) => reagir('fila:conversa-liberada', p), [reagir]),
  );
  useEventoRealtime(
    'fila:conversa-transferida',
    useCallback(
      (p: unknown) => reagir('fila:conversa-transferida', p),
      [reagir],
    ),
  );
  useEventoRealtime(
    'automacao:alerta',
    useCallback((p: unknown) => reagir('automacao:alerta', p), [reagir]),
  );

  // Titulo da aba: e o indicador que funciona com o navegador minimizado.
  useEffect(() => {
    document.title =
      ativo && resumo.pendentes > 0 ? `(${resumo.pendentes}) ${TITULO}` : TITULO;

    return () => {
      document.title = TITULO;
    };
  }, [ativo, resumo.pendentes]);

  const alternarSom = useCallback(() => {
    setSomLigado((ligado) => {
      const novo = !ligado;

      localStorage.setItem(CHAVE_SOM, novo ? 'ligado' : 'desligado');
      // O clique e o gesto que o navegador exige para liberar audio.
      if (novo) destravarSom();

      return novo;
    });
  }, []);

  const pedirPush = useCallback(async () => {
    setPermissaoPush(await pedirPermissao());
  }, []);

  const valor = useMemo(
    () => ({
      resumo,
      somLigado,
      alternarSom,
      permissaoPush,
      pedirPush,
      ultimoAviso,
      descartarAviso: () => setUltimoAviso(null),
      recarregarResumo,
    }),
    [
      resumo,
      somLigado,
      alternarSom,
      permissaoPush,
      pedirPush,
      ultimoAviso,
      recarregarResumo,
    ],
  );

  return (
    <NotificacoesContext.Provider value={valor}>
      {children}
    </NotificacoesContext.Provider>
  );
}

export function useNotificacoes(): NotificacoesValor {
  const contexto = useContext(NotificacoesContext);

  if (!contexto) {
    throw new Error('useNotificacoes precisa estar dentro de NotificacoesProvider');
  }

  return contexto;
}
