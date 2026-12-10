import { useEffect, useState } from 'react';
import { obterSituacaoDaEmpresa } from '../../lib/api';

/**
 * Aviso fixo enquanto a empresa esta lado a lado com a plataforma anterior
 * (Lote 10). Quem atende precisa saber que o bot esta quieto e que a outra
 * plataforma ainda responde no mesmo numero.
 */
export function AvisoLadoALado() {
  const [desde, setDesde] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;

    obterSituacaoDaEmpresa()
      .then((situacao) => {
        if (vivo) setDesde(situacao.ladoALadoDesde);
      })
      // Sem a situacao, o painel segue igual: o aviso e so um lembrete.
      .catch(() => undefined);

    return () => {
      vivo = false;
    };
  }, []);

  if (!desde) return null;

  return (
    <p className="aviso aviso-lado-a-lado" role="note">
      <strong>Lado a lado com a plataforma anterior</strong> desde{' '}
      {new Date(desde).toLocaleDateString('pt-BR')}: tudo o que chega fica
      guardado aqui, mas o bot, a IA, as automações e os avisos não mandam
      nada. Só sai o que a equipe enviar daqui, e a outra plataforma ainda
      responde no mesmo número: combinem quem atende, para o cliente não
      receber resposta em dobro. As conversas novas aparecem em Todas.
    </p>
  );
}
