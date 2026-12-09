import { useCallback, useEffect, useRef, useState } from 'react';
import { useEventoRealtime } from '../../contexts/RealtimeContext';
import {
  assumirConversa,
  detalharConversa,
  liberarConversa,
  listarConversas,
  listarFila,
  listarMensagens,
  listarRespostasRapidas,
  marcarConversaComoLida,
  enviarMidiaNaConversa,
  responderConversa,
  salvarDadosDoCliente,
  sugestoesDaConversa,
} from '../../lib/api';
import type {
  DetalheDaConversa,
  ItemDaFila,
  MensagemDoPainel,
  RespostaRapida,
  ResumoDeConversa,
  SugestaoDoAssistente,
} from '../../types';
import { DadosDoCliente } from './DadosDoCliente';
import { HistoricoDaConversa } from './HistoricoDaConversa';
import { ListaConversas, type Aba } from './ListaConversas';

/** Eventos do servidor que mudam o que o painel mostra (ETP6/ETP13). */
const EVENTOS = [
  'atendimento:mensagem',
  'atendimento:mensagem-enviada',
  'fila:conversa-assumida',
  'fila:conversa-liberada',
  'fila:conversa-transferida',
  'conversa:lida',
  'assistente:sugestao',
  'atendimento:transcricao',
];

/**
 * Painel de conversas em 3 colunas (ETP6).
 *
 * A atualizacao em tempo real recarrega o que esta na tela em vez de aplicar
 * cada evento incrementalmente: numa clinica o volume e pequeno, e recarregar
 * evita a classe de bug em que a tela diverge do banco depois de uma sequencia
 * de eventos fora de ordem. O debounce impede rajada de requisicoes quando
 * chegam varios eventos juntos.
 */
export function PainelConversas({
  usuarioId,
  conversaInicial,
}: {
  usuarioId: string;
  /** Conversa aberta a partir de outra tela (por exemplo, um cartão do Kanban). */
  conversaInicial?: string | null;
}) {
  const [aba, setAba] = useState<Aba>('fila');
  const [busca, setBusca] = useState('');
  const [fila, setFila] = useState<ItemDaFila[]>([]);
  const [conversas, setConversas] = useState<ResumoDeConversa[]>([]);
  const [selecionada, setSelecionada] = useState<string | null>(null);
  const [detalhe, setDetalhe] = useState<DetalheDaConversa | null>(null);
  const [mensagens, setMensagens] = useState<MensagemDoPainel[]>([]);
  const [sugestoes, setSugestoes] = useState<SugestaoDoAssistente[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [respostasRapidas, setRespostasRapidas] = useState<RespostaRapida[]>(
    [],
  );

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const carregarLista = useCallback(async () => {
    const [novaFila, novasConversas] = await Promise.all([
      listarFila(),
      listarConversas({ apenasMinhas: aba === 'minhas', busca }),
    ]);

    setFila(novaFila);
    setConversas(novasConversas);
    setCarregando(false);
  }, [aba, busca]);

  const carregarConversa = useCallback(async (conversaId: string) => {
    const [novoDetalhe, novasMensagens, novasSugestoes] = await Promise.all([
      detalharConversa(conversaId),
      listarMensagens(conversaId),
      // Sem as sugestões do assistente (Lote 3), a conversa abre igual.
      sugestoesDaConversa(conversaId).catch(() => []),
    ]);

    setDetalhe(novoDetalhe);
    setMensagens(novasMensagens);
    setSugestoes(novasSugestoes);
  }, []);

  const recarregar = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);

    timer.current = setTimeout(() => {
      void carregarLista();
      if (selecionada) void carregarConversa(selecionada);
    }, 300);
  }, [carregarLista, carregarConversa, selecionada]);

  useEffect(() => {
    setCarregando(true);
    void carregarLista();
  }, [carregarLista]);

  // Sem as respostas o composer continua funcionando; so nao sugere nada.
  useEffect(() => {
    void listarRespostasRapidas()
      .then(setRespostasRapidas)
      .catch(() => setRespostasRapidas([]));
  }, []);

  useEffect(() => {
    if (!conversaInicial) return;

    setSelecionada(conversaInicial);
    setAba('todas');
    void carregarConversa(conversaInicial);
  }, [conversaInicial, carregarConversa]);

  useEventoRealtime(EVENTOS, recarregar);

  const selecionar = async (conversaId: string) => {
    setSelecionada(conversaId);
    setErro(null);
    await carregarConversa(conversaId);
    // Abrir a conversa e o que zera o badge de nao lidas (ETP13).
    await marcarConversaComoLida(conversaId).catch(() => undefined);
    void carregarLista();
  };

  const executar = async (acao: () => Promise<unknown>) => {
    setErro(null);
    try {
      await acao();
      await carregarLista();
      if (selecionada) await carregarConversa(selecionada);
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : 'Falha na operação');
    }
  };

  const assumir = (conversaId: string) =>
    executar(async () => {
      await assumirConversa(conversaId);
      setSelecionada(conversaId);
      setAba('minhas');
    });

  const enviar = async (texto: string, arquivo?: File, sugestaoId?: string) => {
    if (!selecionada) return;

    setEnviando(true);
    setErro(null);

    try {
      // Com arquivo, o texto vai como legenda dele (Lote 2).
      if (arquivo) {
        await enviarMidiaNaConversa(selecionada, arquivo, texto || undefined);
      } else {
        await responderConversa(selecionada, texto, sugestaoId);
      }
      await carregarConversa(selecionada);
      void carregarLista();
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : 'Falha ao enviar');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className={selecionada ? 'painel com-conversa' : 'painel'}>
      <ListaConversas
        aba={aba}
        aoTrocarAba={setAba}
        busca={busca}
        aoBuscar={setBusca}
        fila={fila}
        conversas={conversas}
        selecionada={selecionada}
        aoSelecionar={(id) => void selecionar(id)}
        aoAssumir={(id) => void assumir(id)}
        usuarioId={usuarioId}
        carregando={carregando}
      />

      <HistoricoDaConversa
        detalhe={detalhe}
        mensagens={mensagens}
        usuarioId={usuarioId}
        enviando={enviando}
        erro={erro}
        aoEnviar={(texto, arquivo, sugestaoId) =>
          void enviar(texto, arquivo, sugestaoId)
        }
        sugestoesDoAssistente={sugestoes}
        aoVoltar={() => {
          setSelecionada(null);
          setDetalhe(null);
          setMensagens([]);
          setSugestoes([]);
        }}
        respostasRapidas={respostasRapidas}
        aoEnviarTemplate={() => {
          // O componente de template já enviou; aqui só recarregamos para a
          // mensagem aparecer no histórico e na prévia da lista.
          if (selecionada) void carregarConversa(selecionada);
          void carregarLista();
        }}
        aoAssumir={() => selecionada && void assumir(selecionada)}
        aoLiberar={() =>
          selecionada && void executar(() => liberarConversa(selecionada))
        }
      />

      <DadosDoCliente
        detalhe={detalhe}
        aoSalvar={async (dados) => {
          if (!selecionada) return;

          const atualizado = await salvarDadosDoCliente(selecionada, dados);
          setDetalhe(atualizado);
          void carregarLista();
        }}
      />
    </div>
  );
}
