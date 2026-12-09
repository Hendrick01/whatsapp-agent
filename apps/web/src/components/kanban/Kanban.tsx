import { useCallback, useEffect, useState } from 'react';
import { useEventoRealtime } from '../../contexts/RealtimeContext';
import { listarQuadro, moverCartao } from '../../lib/api';
import type {
  CartaoDoFunil,
  ColunaDoFunil,
  DetalhesDaMudanca,
  MotivoPerda,
  StatusFunil,
} from '../../types';

/** Colunas na ordem da ETP7. Faltou e Perdido são saídas do fluxo, não etapas. */
export const ROTULOS: Record<StatusFunil, string> = {
  NOVO_LEAD: 'Novos Leads',
  EM_ATENDIMENTO: 'Em Atendimento',
  ORCAMENTO: 'Orçamento',
  AGENDADO: 'Agendado',
  CONCLUIDO: 'Concluído',
  FALTOU: 'Faltou',
  PERDIDO: 'Perdido',
};

const SAIDAS: StatusFunil[] = ['FALTOU', 'PERDIDO'];

/** Lote 2: sem motivo a perda não entra no resumo, e ninguém aprende com ela. */
export const MOTIVOS_DA_PERDA: Record<MotivoPerda, string> = {
  PRECO: 'Preço',
  PAGAMENTO: 'Forma de pagamento',
  OUTRA_CLINICA: 'Escolheu outra empresa',
  PAROU_DE_RESPONDER: 'Parou de responder',
  DESISTIU: 'Desistiu do tratamento',
  OUTRO: 'Outro motivo',
};

/**
 * Mudança que espera um detalhe antes de ir ao servidor (Lote 2): o dia de
 * retomar o orçamento (opcional) ou o motivo da perda (obrigatório).
 */
interface Pedido {
  clienteId: string;
  nome: string;
  destino: 'ORCAMENTO' | 'PERDIDO';
  retomarEm: string | null;
}

interface Props {
  /** Abre a conversa do cartão no painel de atendimento. */
  aoAbrirConversa: (conversaId: string) => void;
}

/**
 * Kanban do funil (ETP7).
 *
 * O quadro reflete `clientes.status_funil` — a mesma coluna que a Fase 5 já mexe
 * sozinha quando um paciente volta a falar. Aqui entra a mudança manual, que é
 * como a clínica registra orçamento enviado, agendamento e desfecho.
 *
 * Arrastar é o gesto natural, mas cada cartão também tem um seletor: teclado e
 * leitor de tela não arrastam, e num quadro de sete colunas o seletor costuma
 * ser mais rápido do que atravessar a tela com o mouse.
 */
export function Kanban({ aoAbrirConversa }: Props) {
  const [colunas, setColunas] = useState<ColunaDoFunil[]>([]);
  const [busca, setBusca] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [arrastando, setArrastando] = useState<string | null>(null);
  const [pedido, setPedido] = useState<Pedido | null>(null);

  /**
   * `limparErro` existe para a recarga que acontece depois de mover: ali o erro
   * na tela e o motivo da recusa, e apaga-lo esconderia justamente o que o
   * atendente precisa ler.
   */
  const carregar = useCallback(
    async (limparErro = true) => {
      try {
        setColunas(await listarQuadro(busca));
        if (limparErro) setErro(null);
      } catch (falha) {
        setErro(falha instanceof Error ? falha.message : 'Falha ao carregar');
      } finally {
        setCarregando(false);
      }
    },
    [busca],
  );

  useEffect(() => {
    void carregar();
  }, [carregar]);

  // O quadro é compartilhado: se outro atendente move um cartão, o meu anda.
  useEventoRealtime(['kanban:cartao-movido', 'atendimento:mensagem'], () => {
    void carregar();
  });

  const mover = async (
    clienteId: string,
    destino: StatusFunil,
    detalhes: DetalhesDaMudanca = {},
  ) => {
    setErro(null);

    // Move na tela antes da resposta: o quadro precisa parecer instantâneo, e a
    // recarga logo abaixo corrige se o servidor discordar.
    setColunas((atuais) =>
      atuais.map((coluna) => ({
        ...coluna,
        cartoes: coluna.cartoes.filter(
          (cartao) => cartao.clienteId !== clienteId,
        ),
      })),
    );

    let recusou = false;

    try {
      await moverCartao(clienteId, destino, detalhes);
    } catch (falha) {
      recusou = true;
      setErro(falha instanceof Error ? falha.message : 'Falha ao mover');
    } finally {
      await carregar(!recusou);
    }
  };

  /** Orçamento e Perdido pedem um detalhe antes; o resto move direto. */
  const pedirOuMover = (clienteId: string, destino: StatusFunil) => {
    const origem = colunas.find((coluna) =>
      coluna.cartoes.some((cartao) => cartao.clienteId === clienteId),
    );
    const cartao = origem?.cartoes.find((item) => item.clienteId === clienteId);

    if (origem?.status === destino) return;

    if (cartao && (destino === 'ORCAMENTO' || destino === 'PERDIDO')) {
      setPedido({
        clienteId,
        nome: cartao.nome ?? cartao.telefone,
        destino,
        retomarEm: cartao.retomarEm,
      });
      return;
    }

    void mover(clienteId, destino);
  };

  return (
    <div className="kanban">
      <div className="kanban-topo">
        <input
          className="painel-busca"
          placeholder="Buscar por nome ou telefone"
          value={busca}
          onChange={(evento) => setBusca(evento.target.value)}
        />
        {erro && <span className="erro">{erro}</span>}
      </div>

      {pedido && (
        <DetalheDaMudanca
          key={`${pedido.clienteId}:${pedido.destino}`}
          pedido={pedido}
          aoConfirmar={(detalhes) => {
            setPedido(null);
            void mover(pedido.clienteId, pedido.destino, detalhes);
          }}
          aoCancelar={() => setPedido(null)}
        />
      )}

      {carregando ? (
        <p className="vazio">Carregando…</p>
      ) : (
        <div className="kanban-colunas">
          {colunas.map((coluna) => (
            <section
              key={coluna.status}
              className={
                SAIDAS.includes(coluna.status)
                  ? 'kanban-coluna saida'
                  : 'kanban-coluna'
              }
              onDragOver={(evento) => evento.preventDefault()}
              onDrop={(evento) => {
                evento.preventDefault();
                const clienteId =
                  evento.dataTransfer.getData('text/plain') || arrastando;

                if (clienteId) pedirOuMover(clienteId, coluna.status);
                setArrastando(null);
              }}
            >
              <header>
                <h3>{ROTULOS[coluna.status]}</h3>
                <span className="badge">{coluna.total}</span>
              </header>

              <div className="kanban-cartoes">
                {coluna.cartoes.map((cartao) => (
                  <Cartao
                    key={cartao.clienteId}
                    cartao={cartao}
                    coluna={coluna.status}
                    aoArrastar={setArrastando}
                    aoMover={pedirOuMover}
                    aoPedirData={(item) =>
                      setPedido({
                        clienteId: item.clienteId,
                        nome: item.nome ?? item.telefone,
                        destino: 'ORCAMENTO',
                        retomarEm: item.retomarEm,
                      })
                    }
                    aoAbrirConversa={aoAbrirConversa}
                  />
                ))}

                {coluna.cartoes.length === 0 && (
                  <p className="vazio pequeno">Vazia</p>
                )}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function DetalheDaMudanca({
  pedido,
  aoConfirmar,
  aoCancelar,
}: {
  pedido: Pedido;
  aoConfirmar: (detalhes: DetalhesDaMudanca) => void;
  aoCancelar: () => void;
}) {
  const [retomarEm, setRetomarEm] = useState(pedido.retomarEm ?? '');
  const [motivo, setMotivo] = useState<MotivoPerda | ''>('');
  const orcamento = pedido.destino === 'ORCAMENTO';

  return (
    <form
      className="kanban-detalhe"
      aria-label={`Mover ${pedido.nome} para ${ROTULOS[pedido.destino]}`}
      onSubmit={(evento) => {
        evento.preventDefault();

        if (orcamento) {
          aoConfirmar({ retomarEm: retomarEm || null });
        } else if (motivo) {
          aoConfirmar({ motivoPerda: motivo });
        }
      }}
    >
      <strong>
        {pedido.nome} → {ROTULOS[pedido.destino]}
      </strong>

      {orcamento ? (
        <label>
          Retomar o contato em
          <input
            type="date"
            value={retomarEm}
            onChange={(evento) => setRetomarEm(evento.target.value)}
          />
        </label>
      ) : (
        <label>
          Motivo da perda
          <select
            value={motivo}
            onChange={(evento) =>
              setMotivo(evento.target.value as MotivoPerda | '')
            }
          >
            <option value="" disabled>
              Escolha o motivo
            </option>
            {(Object.keys(MOTIVOS_DA_PERDA) as MotivoPerda[]).map((chave) => (
              <option key={chave} value={chave}>
                {MOTIVOS_DA_PERDA[chave]}
              </option>
            ))}
          </select>
        </label>
      )}

      <button
        type="submit"
        className="pequeno"
        disabled={!orcamento && !motivo}
      >
        Salvar
      </button>
      <button type="button" className="secundario pequeno" onClick={aoCancelar}>
        Cancelar
      </button>
    </form>
  );
}

/** Hoje no relógio de quem está olhando, no formato das datas do quadro. */
function hojeNoNavegador(): string {
  const agora = new Date();
  const dois = (numero: number) => String(numero).padStart(2, '0');

  return `${agora.getFullYear()}-${dois(agora.getMonth() + 1)}-${dois(agora.getDate())}`;
}

function textoDoRetorno(retomarEm: string | null): {
  texto: string;
  vencido: boolean;
} {
  if (!retomarEm) return { texto: 'Definir dia de retomar', vencido: false };

  const hoje = hojeNoNavegador();
  const [, mes, dia] = retomarEm.split('-');

  if (retomarEm === hoje) return { texto: 'Retomar hoje', vencido: true };
  if (retomarEm < hoje) {
    return { texto: `Retomar desde ${dia}/${mes}`, vencido: true };
  }

  return { texto: `Retomar em ${dia}/${mes}`, vencido: false };
}

function Cartao({
  cartao,
  coluna,
  aoArrastar,
  aoMover,
  aoPedirData,
  aoAbrirConversa,
}: {
  cartao: CartaoDoFunil;
  coluna: StatusFunil;
  aoArrastar: (clienteId: string | null) => void;
  aoMover: (clienteId: string, destino: StatusFunil) => void;
  aoPedirData: (cartao: CartaoDoFunil) => void;
  aoAbrirConversa: (conversaId: string) => void;
}) {
  const nome = cartao.nome ?? cartao.telefone;
  const retorno = textoDoRetorno(cartao.retomarEm);

  return (
    <article
      className="kanban-cartao"
      draggable
      onDragStart={(evento) => {
        evento.dataTransfer.setData('text/plain', cartao.clienteId);
        aoArrastar(cartao.clienteId);
      }}
      onDragEnd={() => aoArrastar(null)}
    >
      <strong>{nome}</strong>
      <p className="item-previa">
        {cartao.tratamento ?? 'Sem tratamento informado'} · {cartao.origem}
      </p>

      {coluna === 'ORCAMENTO' && (
        <button
          type="button"
          className={
            retorno.vencido ? 'kanban-retomar vencido' : 'kanban-retomar'
          }
          aria-label={`${retorno.texto}: mudar o dia de retomar ${nome}`}
          onClick={() => aoPedirData(cartao)}
        >
          {retorno.texto}
        </button>
      )}

      {coluna === 'PERDIDO' && cartao.motivoPerda && (
        <p className="kanban-motivo">
          Motivo: {MOTIVOS_DA_PERDA[cartao.motivoPerda]}
        </p>
      )}

      <div className="kanban-cartao-acoes">
        <label className="oculto" htmlFor={`mover-${cartao.clienteId}`}>
          Mover {nome} para
        </label>
        <select
          id={`mover-${cartao.clienteId}`}
          value={coluna}
          onChange={(evento) =>
            aoMover(cartao.clienteId, evento.target.value as StatusFunil)
          }
        >
          {(Object.keys(ROTULOS) as StatusFunil[]).map((status) => (
            <option key={status} value={status}>
              {ROTULOS[status]}
            </option>
          ))}
        </select>

        {cartao.conversaId && (
          <button
            className="secundario pequeno"
            onClick={() => aoAbrirConversa(cartao.conversaId as string)}
          >
            Abrir
          </button>
        )}
      </div>
    </article>
  );
}
