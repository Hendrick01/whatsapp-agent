import { useEffect } from 'react';
import { useNotificacoes } from '../../contexts/NotificacoesContext';

/** Quanto tempo o aviso fica na tela antes de sumir sozinho. */
const DURACAO_MS = 8000;

/**
 * Aviso dentro da propria tela (ETP13).
 *
 * A notificacao do navegador so aparece com a aba em segundo plano; quem esta no
 * Kanban ou na Agenda continuaria sem ver que chegou paciente na fila. Esta
 * faixa cobre esse caso e ainda leva direto para a conversa.
 */
export function FaixaDeAviso({
  aoAbrirConversa,
}: {
  aoAbrirConversa: (conversaId: string) => void;
}) {
  const { ultimoAviso, descartarAviso } = useNotificacoes();

  useEffect(() => {
    if (!ultimoAviso) return;

    const timer = setTimeout(descartarAviso, DURACAO_MS);

    return () => clearTimeout(timer);
  }, [ultimoAviso, descartarAviso]);

  if (!ultimoAviso) return null;

  return (
    <div className={`faixa-aviso ${ultimoAviso.tipo.toLowerCase()}`} role="status">
      <div>
        <strong>{ultimoAviso.titulo}</strong>
        <p>{ultimoAviso.corpo}</p>
      </div>

      <div className="faixa-acoes">
        {ultimoAviso.conversaId && (
          <button
            className="primario pequeno"
            onClick={() => {
              aoAbrirConversa(ultimoAviso.conversaId!);
              descartarAviso();
            }}
          >
            Abrir
          </button>
        )}
        <button
          className="secundario pequeno"
          onClick={descartarAviso}
          aria-label="Dispensar aviso"
        >
          ✕
        </button>
      </div>
    </div>
  );
}
