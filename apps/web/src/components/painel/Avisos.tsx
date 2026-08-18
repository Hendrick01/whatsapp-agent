import { useNotificacoes } from '../../contexts/NotificacoesContext';

/**
 * Controle dos avisos no cabecalho (ETP13).
 *
 * Som e push sao escolha de quem esta atendendo: recepcao com paciente na
 * cadeira pode querer silencio, e a permissao de notificacao do navegador so faz
 * sentido pedir quando alguem clica pedindo por ela.
 */
export function Avisos() {
  const { resumo, somLigado, alternarSom, permissaoPush, pedirPush } =
    useNotificacoes();

  return (
    <div className="avisos">
      <span
        className={resumo.pendentes > 0 ? 'avisos-contador ativo' : 'avisos-contador'}
        title={`${resumo.naFila} na fila · ${resumo.minhasNaoLidas} não lidas nas minhas conversas`}
        aria-label={`${resumo.pendentes} atendimentos pendentes`}
      >
        {resumo.pendentes} pendente{resumo.pendentes === 1 ? '' : 's'}
      </span>

      <button
        className={somLigado ? 'aviso-botao ligado' : 'aviso-botao'}
        onClick={alternarSom}
        title={somLigado ? 'Desligar o som dos avisos' : 'Ligar o som dos avisos'}
        aria-pressed={somLigado}
      >
        {somLigado ? '🔔' : '🔕'}
      </button>

      {permissaoPush === 'default' && (
        <button
          className="aviso-botao"
          onClick={() => void pedirPush()}
          title="Receber aviso do navegador quando a aba estiver em segundo plano"
        >
          Ativar avisos
        </button>
      )}

      {permissaoPush === 'denied' && (
        <span
          className="aviso-bloqueado"
          title="O navegador bloqueou as notificações deste site. Libere nas configurações do navegador."
        >
          avisos bloqueados
        </span>
      )}
    </div>
  );
}
