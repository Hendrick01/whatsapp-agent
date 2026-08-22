import { useEffect, useState } from 'react';
import { baixarArquivoDaMensagem } from '../../lib/api';
import type { MensagemDoPainel } from '../../types';

/**
 * Anexo que o paciente mandou (Fase 15).
 *
 * O arquivo não tem URL pública: ele sai da API autenticada e vira um `blob:`
 * local. É por isso que a imagem não é um `<img src="/api/...">` simples — o
 * `src` de uma tag não carrega o token da sessão.
 *
 * Enquanto o download da fila não termina, o painel diz "recebendo", e não
 * "arquivo indisponível": as duas situações são diferentes para quem está
 * atendendo, e a primeira se resolve sozinha em segundos.
 */
export function Anexo({ mensagem }: { mensagem: MensagemDoPainel }) {
  const [url, setUrl] = useState<string | null>(null);
  const [erro, setErro] = useState(false);

  const disponivel = mensagem.arquivoDisponivel;

  useEffect(() => {
    if (!disponivel) {
      return;
    }

    let vivo = true;
    let criada: string | null = null;

    baixarArquivoDaMensagem(mensagem.id)
      .then((blob) => {
        if (!vivo) {
          return;
        }
        criada = URL.createObjectURL(blob);
        setUrl(criada);
      })
      .catch(() => vivo && setErro(true));

    return () => {
      vivo = false;
      // Sem revogar, cada conversa aberta deixaria o arquivo na memória da aba
      // — e o atendente passa o dia inteiro nesta tela.
      if (criada) {
        URL.revokeObjectURL(criada);
      }
    };
  }, [mensagem.id, disponivel]);

  const nome = mensagem.arquivoNome ?? mensagem.tipo.toLowerCase();

  if (!disponivel) {
    return (
      <em className="anexo-aviso">Recebendo {nome}…</em>
    );
  }

  if (erro) {
    return <em className="anexo-aviso">Não foi possível abrir {nome}</em>;
  }

  if (!url) {
    return <em className="anexo-aviso">Abrindo {nome}…</em>;
  }

  const mime = mensagem.arquivoMime ?? '';

  if (mime.startsWith('image/')) {
    return (
      <a className="anexo" href={url} target="_blank" rel="noreferrer">
        <img src={url} alt={nome} />
      </a>
    );
  }

  if (mime.startsWith('audio/')) {
    // Áudio é o formato mais comum de paciente no WhatsApp; tocar sem sair da
    // conversa é o que evita o atendente baixar arquivo por arquivo.
    return <audio className="anexo" controls src={url} />;
  }

  if (mime.startsWith('video/')) {
    return <video className="anexo" controls src={url} />;
  }

  return (
    <a className="anexo-arquivo" href={url} download={nome}>
      📎 {nome}
    </a>
  );
}
