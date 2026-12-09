import type { ItemDaFila, ResumoDeConversa } from '../../types';

export type Aba = 'fila' | 'minhas' | 'todas';

interface Props {
  aba: Aba;
  aoTrocarAba: (aba: Aba) => void;
  busca: string;
  aoBuscar: (busca: string) => void;
  fila: ItemDaFila[];
  conversas: ResumoDeConversa[];
  selecionada: string | null;
  aoSelecionar: (conversaId: string) => void;
  aoAssumir: (conversaId: string) => void;
  usuarioId: string;
  carregando: boolean;
}

const rotulosDeStatus: Record<string, string> = {
  BOT: 'triagem',
  AGUARDANDO: 'na fila',
  EM_ATENDIMENTO: 'em atendimento',
  ENCERRADA: 'encerrada',
};

/** "há 3 min", "há 2 h" — o painel se importa com o tempo relativo, nao com a data. */
export function desde(iso: string | null): string {
  if (!iso) return '';

  const minutos = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);

  if (minutos < 1) return 'agora';
  if (minutos < 60) return `há ${minutos} min`;

  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `há ${horas} h`;

  return `há ${Math.floor(horas / 24)} d`;
}

/**
 * Coluna 1 da ETP6: lista de conversas.
 *
 * As abas separam o que exige acao (fila) do que ja e meu, porque sao dois modos
 * de trabalho diferentes: pegar trabalho novo e tocar o que ja peguei.
 */
export function ListaConversas({
  aba,
  aoTrocarAba,
  busca,
  aoBuscar,
  fila,
  conversas,
  selecionada,
  aoSelecionar,
  aoAssumir,
  usuarioId,
  carregando,
}: Props) {
  return (
    <aside className="painel-coluna painel-lista">
      <div className="painel-abas">
        {(
          [
            ['fila', `Fila${fila.length ? ` (${fila.length})` : ''}`],
            ['minhas', 'Minhas'],
            ['todas', 'Todas'],
          ] as [Aba, string][]
        ).map(([valor, rotulo]) => (
          <button
            key={valor}
            className={aba === valor ? 'aba ativa' : 'aba'}
            onClick={() => aoTrocarAba(valor)}
          >
            {rotulo}
          </button>
        ))}
      </div>

      <input
        className="painel-busca"
        placeholder="Buscar por nome ou telefone"
        value={busca}
        onChange={(evento) => aoBuscar(evento.target.value)}
      />

      <div className="painel-itens">
        {carregando && <p className="vazio">Carregando…</p>}

        {aba === 'fila'
          ? fila.map((item) => (
              <div
                key={item.conversaId}
                className={
                  selecionada === item.conversaId ? 'item selecionado' : 'item'
                }
                onClick={() => aoSelecionar(item.conversaId)}
              >
                <div className="item-topo">
                  <strong>{item.nome ?? item.telefone}</strong>
                  <span className="tempo">{desde(item.esperandoDesde)}</span>
                </div>
                <p className="item-previa">
                  {item.tratamento ?? 'Sem tratamento informado'} · {item.origem}
                </p>
                <div className="item-acoes">
                  {item.atendenteSugeridoId === usuarioId && (
                    <span className="etiqueta sugerida">sugerida para você</span>
                  )}
                  {item.unidade && (
                    <span className="etiqueta unidade">{item.unidade}</span>
                  )}
                  <button
                    className="primario pequeno"
                    onClick={(evento) => {
                      evento.stopPropagation();
                      aoAssumir(item.conversaId);
                    }}
                  >
                    Assumir
                  </button>
                </div>
              </div>
            ))
          : conversas.map((conversa) => (
              <div
                key={conversa.conversaId}
                className={
                  selecionada === conversa.conversaId
                    ? 'item selecionado'
                    : 'item'
                }
                onClick={() => aoSelecionar(conversa.conversaId)}
              >
                <div className="item-topo">
                  <strong>{conversa.nome ?? conversa.telefone}</strong>
                  <span className="tempo">{desde(conversa.ultimaMensagemEm)}</span>
                </div>
                <p className="item-previa">
                  {conversa.ultimaMensagem ?? 'Sem mensagens'}
                </p>
                <div className="item-acoes">
                  <span className={`etiqueta ${conversa.status.toLowerCase()}`}>
                    {rotulosDeStatus[conversa.status] ?? conversa.status}
                  </span>
                  {conversa.unidade && (
                    <span className="etiqueta unidade">{conversa.unidade}</span>
                  )}
                  {conversa.naoLidas > 0 && (
                    <span className="badge">{conversa.naoLidas}</span>
                  )}
                </div>
              </div>
            ))}

        {!carregando &&
          (aba === 'fila' ? fila.length === 0 : conversas.length === 0) && (
            <p className="vazio">
              {aba === 'fila'
                ? 'Ninguém esperando na fila.'
                : 'Nenhuma conversa por aqui.'}
            </p>
          )}
      </div>
    </aside>
  );
}
