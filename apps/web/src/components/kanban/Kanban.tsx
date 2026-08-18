import { useCallback, useEffect, useState } from 'react';
import { useEventoRealtime } from '../../contexts/RealtimeContext';
import { listarQuadro, moverCartao } from '../../lib/api';
import type { CartaoDoFunil, ColunaDoFunil, StatusFunil } from '../../types';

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

  const mover = async (clienteId: string, destino: StatusFunil) => {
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
      await moverCartao(clienteId, destino);
    } catch (falha) {
      recusou = true;
      setErro(falha instanceof Error ? falha.message : 'Falha ao mover');
    } finally {
      await carregar(!recusou);
    }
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

                if (clienteId) void mover(clienteId, coluna.status);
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
                    aoMover={mover}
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

function Cartao({
  cartao,
  coluna,
  aoArrastar,
  aoMover,
  aoAbrirConversa,
}: {
  cartao: CartaoDoFunil;
  coluna: StatusFunil;
  aoArrastar: (clienteId: string | null) => void;
  aoMover: (clienteId: string, destino: StatusFunil) => void;
  aoAbrirConversa: (conversaId: string) => void;
}) {
  const nome = cartao.nome ?? cartao.telefone;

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
