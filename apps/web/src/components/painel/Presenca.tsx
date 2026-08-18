import { useState } from 'react';
import { definirPresenca } from '../../lib/api';

/**
 * Presenca do atendente (ETP9): so quem esta online recebe sugestao de conversa.
 *
 * Fica no cabecalho porque e um estado que o atendente precisa enxergar o tempo
 * todo — sair para o almoco sem marcar offline seria acumular sugestao parada.
 */
export function Presenca() {
  const [online, setOnline] = useState(false);
  const [salvando, setSalvando] = useState(false);

  const alternar = async () => {
    setSalvando(true);
    try {
      const resultado = await definirPresenca(!online);
      setOnline(resultado.online);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <button
      className={online ? 'presenca online' : 'presenca'}
      onClick={() => void alternar()}
      disabled={salvando}
      title="Só atendentes online recebem sugestão de conversa"
    >
      <span className="ponto" />
      {online ? 'Disponível' : 'Indisponível'}
    </button>
  );
}
