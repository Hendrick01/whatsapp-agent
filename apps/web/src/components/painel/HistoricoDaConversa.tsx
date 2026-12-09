import { useEffect, useRef, useState } from 'react';
import type {
  DetalheDaConversa,
  MensagemDoPainel,
  RemetenteMensagem,
  RespostaRapida,
} from '../../types';
import { Anexo } from './Anexo';
import { sugestoesDeAtalho } from './atalhos';
import { EnviarTemplate } from './EnviarTemplate';

/** Tipos que chegam como arquivo (Fase 15). Sticker entra: é imagem. */
const TIPOS_COM_ANEXO = ['IMAGEM', 'AUDIO', 'VIDEO', 'DOCUMENTO', 'STICKER'];

const ehAnexo = (tipo: string): boolean => TIPOS_COM_ANEXO.includes(tipo);

interface Props {
  detalhe: DetalheDaConversa | null;
  mensagens: MensagemDoPainel[];
  usuarioId: string;
  enviando: boolean;
  erro: string | null;
  aoEnviar: (texto: string) => void;
  aoAssumir: () => void;
  aoLiberar: () => void;
  /** Recarrega o histórico depois de um envio que não passou por `aoEnviar`. */
  aoEnviarTemplate: () => void;
  /** Respostas prontas da clínica, chamadas com "/" no composer (Lote 2). */
  respostasRapidas?: RespostaRapida[];
}

const ladoDe: Record<RemetenteMensagem, string> = {
  CLIENTE: 'recebida',
  BOT: 'enviada bot',
  ATENDENTE: 'enviada',
  SISTEMA: 'sistema',
};

const marcaDeEntrega: Record<string, string> = {
  PENDENTE: '⏳',
  ENVIADA: '✓',
  ENTREGUE: '✓✓',
  LIDA: '✓✓',
  FALHOU: '⚠',
  INTERNA: '',
};

const hora = (iso: string): string =>
  new Date(iso).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });

/**
 * Coluna 2 da ETP6: historico da conversa ativa.
 *
 * Mostra tambem as notas de sistema (troca de mao, devolucao por inatividade),
 * porque sao elas que explicam por que a conversa mudou de dono.
 */
export function HistoricoDaConversa({
  detalhe,
  mensagens,
  usuarioId,
  enviando,
  erro,
  aoEnviar,
  aoAssumir,
  aoLiberar,
  aoEnviarTemplate,
  respostasRapidas = [],
}: Props) {
  const [texto, setTexto] = useState('');
  const [destaque, setDestaque] = useState(0);
  /** Esc fecha a lista até o texto mudar. */
  const [listaFechada, setListaFechada] = useState(false);
  const fim = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fim.current?.scrollIntoView({ block: 'end' });
  }, [mensagens.length, detalhe?.conversaId]);

  if (!detalhe) {
    return (
      <section className="painel-coluna painel-conversa">
        <p className="vazio">Escolha uma conversa à esquerda.</p>
      </section>
    );
  }

  const minha = detalhe.atendenteId === usuarioId;
  const semDono = detalhe.atendenteId === null;

  const podeEscrever = minha && detalhe.dentroDaJanela;
  const sugestoes =
    podeEscrever && !listaFechada
      ? sugestoesDeAtalho(texto, respostasRapidas)
      : [];

  const mudarTexto = (novo: string) => {
    setTexto(novo);
    setDestaque(0);
    setListaFechada(false);
  };

  // A resposta entra no composer, e nao sai direto: o atendente ainda pode
  // ajustar o nome do paciente ou um horario antes de enviar.
  const escolher = (resposta: RespostaRapida) => mudarTexto(resposta.texto);

  const enviar = () => {
    const conteudo = texto.trim();

    if (!conteudo || enviando) return;

    aoEnviar(conteudo);
    setTexto('');
  };

  return (
    <section className="painel-coluna painel-conversa">
      <header className="conversa-topo">
        <div>
          <strong>{detalhe.cliente.nome ?? detalhe.cliente.telefone}</strong>
          <span className="subtitulo">
            {detalhe.cliente.telefone}
            {detalhe.status === 'BOT' && ' · em triagem com o bot'}
          </span>
        </div>
        <div className="conversa-acoes">
          {minha ? (
            <button className="secundario pequeno" onClick={aoLiberar}>
              Devolver à fila
            </button>
          ) : (
            <button className="primario pequeno" onClick={aoAssumir}>
              {semDono ? 'Assumir' : 'Assumir de outro'}
            </button>
          )}
        </div>
      </header>

      <div className="mensagens">
        {mensagens.map((mensagem) => (
          <div
            key={mensagem.id}
            className={`mensagem ${ladoDe[mensagem.remetente]}`}
          >
            {ehAnexo(mensagem.tipo) && <Anexo mensagem={mensagem} />}
            {mensagem.texto ?? null}
            <span className="meta">
              {hora(mensagem.enviadaEm)}
              {mensagem.remetente !== 'CLIENTE' && (
                <>
                  {' '}
                  {marcaDeEntrega[mensagem.statusEntrega] ?? ''}
                  {mensagem.statusEntrega === 'FALHOU' && mensagem.erro && (
                    <span className="falha"> {mensagem.erro}</span>
                  )}
                </>
              )}
            </span>
          </div>
        ))}
        <div ref={fim} />
      </div>

      {erro && <p className="erro">{erro}</p>}

      {!detalhe.dentroDaJanela && (
        <div className="fora-da-janela">
          <p className="aviso">
            Fora da janela de 24 h da Meta: só é possível responder com template
            aprovado.
          </p>
          {/* O envio de template só aparece aqui de propósito: dentro da janela
              o texto livre é gratuito, e template é mensagem paga. A API não
              bloqueia o envio dentro da janela — a escolha é de interface. */}
          <EnviarTemplate
            conversaId={detalhe.conversaId}
            habilitado={minha}
            aoEnviar={aoEnviarTemplate}
          />
        </div>
      )}

      {sugestoes.length > 0 && (
        <ul className="atalhos" role="listbox" aria-label="Respostas rápidas">
          {sugestoes.map((resposta, indice) => (
            <li
              key={resposta.id}
              role="option"
              aria-selected={indice === destaque}
              className={indice === destaque ? 'ativo' : undefined}
              onMouseDown={(evento) => {
                // mousedown, e nao click: o textarea nao perde o foco.
                evento.preventDefault();
                escolher(resposta);
              }}
            >
              <strong>/{resposta.atalho}</strong>
              <span>{resposta.texto}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="composer">
        <textarea
          rows={2}
          placeholder={
            minha
              ? 'Escreva sua resposta… (/ para respostas rápidas)'
              : 'Assuma a conversa para poder responder'
          }
          value={texto}
          disabled={!minha || !detalhe.dentroDaJanela}
          onChange={(evento) => mudarTexto(evento.target.value)}
          onKeyDown={(evento) => {
            if (sugestoes.length > 0) {
              const ultimo = sugestoes.length - 1;

              if (evento.key === 'ArrowDown' || evento.key === 'ArrowUp') {
                evento.preventDefault();
                setDestaque((atual) =>
                  evento.key === 'ArrowDown'
                    ? Math.min(atual + 1, ultimo)
                    : Math.max(atual - 1, 0),
                );
                return;
              }

              // Com a lista aberta, Enter escolhe em vez de mandar "/pi" ao
              // paciente.
              if (
                (evento.key === 'Enter' && !evento.shiftKey) ||
                evento.key === 'Tab'
              ) {
                evento.preventDefault();
                escolher(sugestoes[Math.min(destaque, ultimo)]);
                return;
              }

              if (evento.key === 'Escape') {
                evento.preventDefault();
                setListaFechada(true);
                return;
              }
            }

            // Enter envia, Shift+Enter quebra linha — como no WhatsApp Web.
            if (evento.key === 'Enter' && !evento.shiftKey) {
              evento.preventDefault();
              enviar();
            }
          }}
        />
        <button
          className="primario"
          onClick={enviar}
          disabled={!minha || enviando || !texto.trim() || !detalhe.dentroDaJanela}
        >
          {enviando ? 'Enviando…' : 'Enviar'}
        </button>
      </div>
    </section>
  );
}
