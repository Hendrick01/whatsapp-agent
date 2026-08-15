import { useEffect, useState } from 'react';
import type { HealthResponse } from '../types';

interface UseHealthResult {
  health: HealthResponse | null;
  erro: string | null;
}

/** Consulta o readiness da API em intervalo fixo. */
export function useHealth(intervaloMs = 5000): UseHealthResult {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    let ativo = true;

    const buscar = async () => {
      try {
        const resposta = await fetch('/api/health');
        const corpo = (await resposta.json()) as HealthResponse;
        if (!ativo) return;
        setHealth(corpo);
        setErro(null);
      } catch (causa) {
        if (!ativo) return;
        setErro(causa instanceof Error ? causa.message : String(causa));
      }
    };

    void buscar();
    const timer = setInterval(buscar, intervaloMs);

    return () => {
      ativo = false;
      clearInterval(timer);
    };
  }, [intervaloMs]);

  return { health, erro };
}
