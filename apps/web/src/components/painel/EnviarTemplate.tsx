import { useEffect, useState } from 'react';
import * as api from '../../lib/api';
import { ApiError } from '../../lib/api';
import type { TemplateDoPainel } from '../../types';

/** Substitui {{1}}, {{2}}... pelos valores; o que falta continua visível. */
export function previa(texto: string, valores: string[]): string {
  return texto.replace(/\{\{(\d+)\}\}/g, (original, indice: string) => {
    const valor = valores[Number(indice) - 1];

    return valor === undefined || valor.trim() === '' ? original : valor;
  });
}

interface Props {
  conversaId: string;
  /** Só quem assumiu a conversa envia, mesma regra do texto livre. */
  habilitado: boolean;
  aoEnviar: () => void;
}

/**
 * Envio de template quando a janela de 24 h fechou (ETP2).
 *
 * Antes da Fase 14.5 esta caixa não existia: o painel avisava "só é possível
 * responder com template" e não oferecia nenhum caminho. O atendente lia o
 * aviso e não tinha o que fazer.
 *
 * A prévia é a peça central da tela. Template é mensagem paga e não dá para
 * corrigir depois de enviada, então o atendente precisa ver o texto final —
 * com os valores no lugar — antes de apertar o botão.
 */
export function EnviarTemplate({ conversaId, habilitado, aoEnviar }: Props) {
  const [templates, setTemplates] = useState<TemplateDoPainel[]>([]);
  const [escolhido, setEscolhido] = useState<string>('');
  const [valores, setValores] = useState<string[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    let ativo = true;

    api
      .listarTemplates()
      .then((lista) => {
        if (!ativo) return;
        // Só aprovado sai: oferecer os outros seria oferecer um erro.
        setTemplates(lista.filter((item) => item.status === 'APROVADO'));
      })
      .catch(() => undefined);

    return () => {
      ativo = false;
    };
  }, []);

  const template = templates.find((item) => item.id === escolhido);

  const enviar = async () => {
    if (!template) return;

    setErro(null);
    setEnviando(true);

    try {
      await api.enviarTemplateNaConversa(conversaId, template.id, valores);
      setEscolhido('');
      setValores([]);
      aoEnviar();
    } catch (causa) {
      setErro(
        causa instanceof ApiError ? causa.message : 'Não foi possível enviar',
      );
    } finally {
      setEnviando(false);
    }
  };

  if (templates.length === 0) {
    return (
      <p className="subtitle">
        Nenhum template aprovado na Meta ainda — enquanto não houver, não há como
        responder fora da janela.
      </p>
    );
  }

  const faltaPreencher =
    !template ||
    valores.filter((valor) => valor.trim() !== '').length < template.parametros;

  return (
    <div className="enviar-template">
      <label htmlFor="template-escolhido">Responder com template</label>
      <select
        id="template-escolhido"
        value={escolhido}
        disabled={!habilitado}
        onChange={(evento) => {
          setEscolhido(evento.target.value);
          setValores([]);
          setErro(null);
        }}
      >
        <option value="">Escolha um template…</option>
        {templates.map((item) => (
          <option key={item.id} value={item.id}>
            {item.nome}
          </option>
        ))}
      </select>

      {template && (
        <>
          {Array.from({ length: template.parametros }, (_, indice) => (
            <div key={indice}>
              <label htmlFor={`campo-${indice}`}>Campo {indice + 1}</label>
              <input
                id={`campo-${indice}`}
                value={valores[indice] ?? ''}
                disabled={!habilitado}
                onChange={(evento) => {
                  const copia = [...valores];
                  copia[indice] = evento.target.value;
                  setValores(copia);
                }}
              />
            </div>
          ))}

          <p className="template-previa">{previa(template.texto, valores)}</p>
        </>
      )}

      {erro && <p className="erro">{erro}</p>}

      <button
        disabled={!habilitado || enviando || faltaPreencher}
        onClick={() => void enviar()}
      >
        {enviando ? 'Enviando…' : 'Enviar template'}
      </button>
    </div>
  );
}
