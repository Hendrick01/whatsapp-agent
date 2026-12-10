import { useEffect, useState } from 'react';
import { obterAntesDaTroca } from '../../lib/api';
import type { AntesDaTroca as Historico } from '../../types';

interface Props {
  conversaId: string;
  /** Quantas mensagens e de onde, do detalhe da conversa. */
  resumo: { mensagens: number; origem: string };
}

const dataEHora = (iso: string): string =>
  new Date(iso).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

/**
 * O que o cliente conversou na plataforma anterior (Lote 10), trazido pela
 * importacao. Fica fechado no topo da conversa e so carrega quando alguem
 * abre: a maioria das conversas nao precisa dele.
 */
export function AntesDaTroca({ conversaId, resumo }: Props) {
  const [aberto, setAberto] = useState(false);
  const [historico, setHistorico] = useState<Historico | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    setAberto(false);
    setHistorico(null);
    setErro(null);
  }, [conversaId]);

  const alternar = async () => {
    if (aberto) {
      setAberto(false);
      return;
    }

    setAberto(true);
    if (historico) return;

    setErro(null);
    try {
      setHistorico(await obterAntesDaTroca(conversaId));
    } catch (falha) {
      setErro(
        falha instanceof Error
          ? falha.message
          : 'Não deu para carregar o histórico',
      );
    }
  };

  const quantas =
    resumo.mensagens === 1 ? '1 mensagem' : `${resumo.mensagens} mensagens`;

  return (
    <div className="antes-da-troca">
      <button
        type="button"
        className="secundario pequeno"
        aria-expanded={aberto}
        onClick={() => void alternar()}
      >
        {aberto ? 'Esconder' : 'Ver'} antes da troca · {quantas}
        {resumo.origem ? ` de ${resumo.origem}` : ''}
      </button>

      {aberto && (
        <div className="antes-da-troca-lista" aria-label="Antes da troca">
          {erro && <p className="erro">{erro}</p>}
          {!historico && !erro && <p className="vazio">Carregando…</p>}
          {historico && historico.total > historico.mensagens.length && (
            <p className="antes-da-troca-nota">
              Mostrando as {historico.mensagens.length} mais recentes de{' '}
              {historico.total}.
            </p>
          )}
          {historico?.mensagens.map((mensagem) => (
            <div
              key={mensagem.id}
              className={`mensagem importada ${mensagem.doCliente ? 'recebida' : 'enviada'}`}
            >
              {!mensagem.doCliente && mensagem.autor && (
                <span className="sugestao-rotulo">{mensagem.autor}</span>
              )}
              {mensagem.texto}
              <span className="meta">{dataEHora(mensagem.enviadaEm)}</span>
            </div>
          ))}
          {historico && (
            <p className="antes-da-troca-nota">
              Até aqui, a conversa na plataforma anterior. Só leitura: nada
              disso foi enviado por aqui.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
