import type { Estado } from '../types';

interface StatusLineProps {
  rotulo: string;
  estado: Estado;
  valor: string;
}

export function StatusLine({ rotulo, estado, valor }: StatusLineProps) {
  return (
    <div className="check">
      <span>{rotulo}</span>
      <span className="badge">
        <span className={`dot ${estado}`} />
        {valor}
      </span>
    </div>
  );
}
