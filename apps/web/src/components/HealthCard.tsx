import type { HealthResponse } from '../types';
import { StatusLine } from './StatusLine';

const ROTULOS: Record<string, string> = {
  postgres: 'Postgres',
  redis: 'Redis',
  fila: 'Fila BullMQ',
};

interface HealthCardProps {
  health: HealthResponse | null;
  erro: string | null;
}

export function HealthCard({ health, erro }: HealthCardProps) {
  return (
    <section className="card">
      <h2>Saude dos servicos</h2>

      {erro && <p className="muted">API inacessivel: {erro}</p>}
      {!health && !erro && <p className="muted">Consultando…</p>}

      {health && (
        <>
          <StatusLine
            rotulo="API"
            estado={health.status}
            valor={health.status === 'up' ? 'no ar' : 'com falha'}
          />

          {Object.entries(health.checks).map(([nome, check]) => (
            <StatusLine
              key={nome}
              rotulo={ROTULOS[nome] ?? nome}
              estado={check.status}
              valor={
                check.status === 'up'
                  ? `${check.latenciaMs} ms`
                  : (check.erro ?? 'falhou')
              }
            />
          ))}

          <p className="muted rodape">
            ambiente {health.ambiente} · uptime {health.uptimeSegundos}s ·
            ultima checagem{' '}
            {new Date(health.verificadoEm).toLocaleTimeString('pt-BR')}
          </p>
        </>
      )}
    </section>
  );
}
