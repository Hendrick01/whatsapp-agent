import { useState } from 'react';
import { aplicarTema, temaAtual, type Tema } from '../lib/tema';

/**
 * Alterna entre o tema escuro e o claro (Lote 13). Fica no topo do painel e
 * no canto da tela de login. O icone mostra para onde o clique leva: sol
 * para ir ao claro, lua para voltar ao escuro.
 */
export function BotaoTema({ className }: { className?: string }) {
  const [tema, setTema] = useState<Tema>(temaAtual);
  const destino: Tema = tema === 'claro' ? 'escuro' : 'claro';
  const rotulo = destino === 'claro' ? 'Usar tema claro' : 'Usar tema escuro';

  return (
    <button
      type="button"
      className={['secundario', 'botao-tema', className].filter(Boolean).join(' ')}
      aria-label={rotulo}
      title={rotulo}
      onClick={() => {
        aplicarTema(destino);
        setTema(destino);
      }}
    >
      {destino === 'claro' ? <Sol /> : <Lua />}
    </button>
  );
}

function Sol() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <circle cx="12" cy="12" r="4.5" fill="none" stroke="currentColor" strokeWidth="2" />
      <path
        d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function Lua() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path
        d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}
