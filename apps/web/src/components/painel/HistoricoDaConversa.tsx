import { useEffect, useRef, useState } from 'react';
import type {
  DetalheDaConversa,
  MensagemDoPainel,
  RemetenteMensagem,
  RespostaRapida,
  SugestaoDoAssistente,
} from '../../types';
import { Anexo } from './Anexo';
import { AntesDaTroca } from './AntesDaTroca';
import { sugestoesDeAtalho } from './atalhos';
import { EnviarTemplate } from './EnviarTemplate';

/** Tipos que chegam como arquivo (Fase 15). Sticker entra: é imagem. */
const TIPOS_COM_ANEXO = ['IMAGEM', 'AUDIO', 'VIDEO', 'DOCUMENTO', 'STICKER'];

const ehAnexo = (tipo: string): boolean => TIPOS_COM_ANEXO.includes(tipo);

/**
 * O que o atendente pode mandar (Lote 2): a lista da Meta, que a API confere
 * de novo. GIF e WebP ficam de fora: a Meta não os trata como foto.
 */
const ACEITOS_NO_ENVIO = [
  'image/jpeg',
  'image/png',
  'audio/aac',
  'audio/mp4',
  'audio/mpeg',
  'audio/amr',
  'audio/ogg',
  'video/mp4',
  'video/3gpp',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
].join(',');

/** Teto do upload na API (o do vídeo na Meta). */
const TAMANHO_MAXIMO_MB = 16;

interface Props {
  detalhe: DetalheDaConversa | null;
  mensagens: MensagemDoPainel[];
  usuarioId: string;
  enviando: boolean;
  erro: string | null;
  /**
   * Com arquivo, o texto é a legenda dele (Lote 2). `sugestaoId`: o texto
   * veio de "Usar esta resposta" do assistente (Lote 3).
   */
  aoEnviar: (texto: string, arquivo?: File, sugestaoId?: string) => void;
  aoAssumir: () => void;
  aoLiberar: () => void;
  /** Recarrega o histórico depois de um envio que não passou por `aoEnviar`. */
  aoEnviarTemplate: () => void;
  /** Respostas prontas da clínica, chamadas com "/" no composer (Lote 2). */
  respostasRapidas?: RespostaRapida[];
  /** O que o assistente de IA responderia (Lote 3), como nota da equipe. */
  sugestoesDoAssistente?: SugestaoDoAssistente[];
  /** Volta à lista no celular, onde o painel mostra uma coluna por vez. */
  aoVoltar?: () => void;
}

type ItemDaLinha =
  | { tipo: 'mensagem'; em: string; mensagem: MensagemDoPainel }
  | { tipo: 'sugestao'; em: string; sugestao: SugestaoDoAssistente };

/**
 * Mensagens e sugestões numa linha só, pela hora. A que saiu sozinha fica de
 * fora: o paciente já recebeu, e a nota de sistema conta que foi o assistente.
 */
function linhaDoTempo(
  mensagens: MensagemDoPainel[],
  sugestoes: SugestaoDoAssistente[],
): ItemDaLinha[] {
  return [
    ...mensagens.map((mensagem): ItemDaLinha => ({
      tipo: 'mensagem',
      em: mensagem.enviadaEm,
      mensagem,
    })),
    ...sugestoes
      .filter((sugestao) => !sugestao.enviadaSozinha)
      .map((sugestao): ItemDaLinha => ({
        tipo: 'sugestao',
        em: sugestao.criadoEm,
        sugestao,
      })),
  ].sort((a, b) => Date.parse(a.em) - Date.parse(b.em));
}

const ROTULO_DO_MODO: Record<SugestaoDoAssistente['modo'], string> = {
  SOMBRA: 'só para a equipe',
  COPILOTO: 'sugestão',
  SOZINHA: 'sugestão',
};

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
  sugestoesDoAssistente = [],
  aoVoltar,
}: Props) {
  const [texto, setTexto] = useState('');
  const [destaque, setDestaque] = useState(0);
  /** Esc fecha a lista até o texto mudar. */
  const [listaFechada, setListaFechada] = useState(false);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [erroDoArquivo, setErroDoArquivo] = useState<string | null>(null);
  /** Sugestão do assistente que está no composer (Lote 3). */
  const [sugestaoEmUso, setSugestaoEmUso] = useState<string | null>(null);
  const fim = useRef<HTMLDivElement>(null);
  const seletorDeArquivo = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fim.current?.scrollIntoView({ block: 'end' });
  }, [mensagens.length, sugestoesDoAssistente.length, detalhe?.conversaId]);

  useEffect(() => {
    setSugestaoEmUso(null);
  }, [detalhe?.conversaId]);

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
    if (!novo.trim()) setSugestaoEmUso(null);
    setDestaque(0);
    setListaFechada(false);
  };

  // A resposta entra no composer, e nao sai direto: o atendente ainda pode
  // ajustar o nome do paciente ou um horario antes de enviar.
  const escolher = (resposta: RespostaRapida) => mudarTexto(resposta.texto);

  const escolherArquivo = (escolhido: File | undefined) => {
    setErroDoArquivo(null);

    if (!escolhido) return;

    if (escolhido.size > TAMANHO_MAXIMO_MB * 1024 * 1024) {
      setErroDoArquivo(`Arquivo acima de ${TAMANHO_MAXIMO_MB} MB`);
      return;
    }

    setArquivo(escolhido);
  };

  const tirarArquivo = () => {
    setArquivo(null);
    if (seletorDeArquivo.current) seletorDeArquivo.current.value = '';
  };

  const enviar = () => {
    const conteudo = texto.trim();

    if ((!conteudo && !arquivo) || enviando) return;

    if (arquivo) {
      aoEnviar(conteudo, arquivo);
      tirarArquivo();
    } else if (sugestaoEmUso) {
      aoEnviar(conteudo, undefined, sugestaoEmUso);
    } else {
      aoEnviar(conteudo);
    }
    setTexto('');
    setSugestaoEmUso(null);
  };

  return (
    <section className="painel-coluna painel-conversa">
      <header className="conversa-topo">
        {aoVoltar && (
          <button
            type="button"
            className="secundario pequeno voltar-celular"
            aria-label="Voltar às conversas"
            onClick={aoVoltar}
          >
            ←
          </button>
        )}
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
        {detalhe.antesDaTroca && (
          <AntesDaTroca
            conversaId={detalhe.conversaId}
            resumo={detalhe.antesDaTroca}
          />
        )}
        {linhaDoTempo(mensagens, sugestoesDoAssistente).map((item) => {
          if (item.tipo === 'sugestao') {
            const { sugestao } = item;
            const podeUsar =
              podeEscrever &&
              sugestao.modo !== 'SOMBRA' &&
              !sugestao.respondida;

            return (
              <div
                key={`sugestao-${sugestao.id}`}
                className="mensagem sistema sugestao-ia"
                aria-label="Sugestão do assistente"
              >
                <span className="sugestao-rotulo">
                  Assistente · {ROTULO_DO_MODO[sugestao.modo]}
                </span>
                {sugestao.texto}
                {sugestao.motivo && (
                  <span className="meta">
                    Não saiu sozinha: {sugestao.motivo}
                  </span>
                )}
                {podeUsar && (
                  <button
                    type="button"
                    className="secundario pequeno"
                    onClick={() => {
                      setTexto(sugestao.texto);
                      setSugestaoEmUso(sugestao.id);
                    }}
                  >
                    Usar esta resposta
                  </button>
                )}
                <span className="meta">{hora(sugestao.criadoEm)}</span>
              </div>
            );
          }

          const { mensagem } = item;

          return (
            <div
              key={mensagem.id}
              className={`mensagem ${ladoDe[mensagem.remetente]}`}
            >
              {ehAnexo(mensagem.tipo) && <Anexo mensagem={mensagem} />}
              {mensagem.transcricao && (
                <div className="transcricao" aria-label="Transcrição do áudio">
                  <span className="sugestao-rotulo">
                    Transcrição · só a equipe vê
                  </span>
                  {mensagem.transcricao}
                </div>
              )}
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
          );
        })}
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

      {(arquivo || erroDoArquivo) && (
        <div className="composer-anexo">
          {arquivo && (
            <>
              <span>📎 {arquivo.name}</span>
              <button
                type="button"
                className="secundario pequeno"
                aria-label="Remover anexo"
                onClick={tirarArquivo}
              >
                ×
              </button>
            </>
          )}
          {erroDoArquivo && <span className="erro">{erroDoArquivo}</span>}
        </div>
      )}

      <div className="composer">
        <input
          ref={seletorDeArquivo}
          type="file"
          className="oculto"
          accept={ACEITOS_NO_ENVIO}
          aria-label="Escolher arquivo"
          onChange={(evento) => escolherArquivo(evento.target.files?.[0])}
        />
        <button
          type="button"
          className="secundario"
          aria-label="Anexar arquivo"
          title="Foto, áudio, vídeo ou documento"
          disabled={!minha || !detalhe.dentroDaJanela || enviando}
          onClick={() => seletorDeArquivo.current?.click()}
        >
          📎
        </button>
        <textarea
          rows={2}
          placeholder={
            !minha
              ? 'Assuma a conversa para poder responder'
              : arquivo
                ? 'Legenda (opcional)'
                : 'Escreva sua resposta… (/ para respostas rápidas)'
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
          disabled={
            !minha ||
            enviando ||
            (!texto.trim() && !arquivo) ||
            !detalhe.dentroDaJanela
          }
        >
          {enviando ? 'Enviando…' : 'Enviar'}
        </button>
      </div>
    </section>
  );
}
