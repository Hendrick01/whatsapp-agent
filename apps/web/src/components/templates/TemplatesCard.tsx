import { useCallback, useEffect, useState } from 'react';
import { useEventoRealtime } from '../../contexts/RealtimeContext';
import * as api from '../../lib/api';
import { ApiError } from '../../lib/api';
import type {
  CategoriaTemplate,
  StatusAprovacaoMeta,
  TemplateDoPainel,
} from '../../types';

const STATUS: StatusAprovacaoMeta[] = [
  'PENDENTE',
  'APROVADO',
  'REJEITADO',
  'PAUSADO',
  'DESATIVADO',
];

const CATEGORIAS: CategoriaTemplate[] = [
  'UTILITY',
  'MARKETING',
  'AUTHENTICATION',
];

/**
 * Gestão dos templates da Meta (ETP2/ETP14).
 *
 * O buraco que esta tela fecha: até a Fase 14.5, o status de aprovação nascia
 * `PENDENTE` no seed e nada no sistema mudava isso — as três automações pagas
 * da ETP14 ficavam inertes até alguém rodar SQL na mão.
 *
 * O cadastro e a aprovação continuam sendo feitos no painel da Meta (decisão da
 * ETP2 de ir direto, sem BSP). Desde o Lote 1 o resultado chega sozinho pelo
 * webhook (aprovação, rejeição, pausa, mudança de categoria) e a lista recarrega
 * quando ele chega; o registro manual continua aqui para corrigir.
 */
export function TemplatesCard() {
  const [templates, setTemplates] = useState<TemplateDoPainel[]>([]);
  const [emEdicao, setEmEdicao] = useState<string | null>(null);
  const [texto, setTexto] = useState('');
  const [metaNome, setMetaNome] = useState('');
  const [novo, setNovo] = useState(false);
  const [nomeNovo, setNomeNovo] = useState('');
  const [textoNovo, setTextoNovo] = useState('');
  const [categoriaNova, setCategoriaNova] = useState<CategoriaTemplate>('UTILITY');
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    try {
      setTemplates(await api.listarTemplates());
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha ao carregar');
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  useEventoRealtime('templates:meta', () => void carregar());

  const executar = async (acao: () => Promise<void>) => {
    setErro(null);
    setOcupado(true);

    try {
      await acao();
      await carregar();
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha na operação');
    } finally {
      setOcupado(false);
    }
  };

  const abrirEdicao = (template: TemplateDoPainel) => {
    setEmEdicao(template.id);
    setTexto(template.texto);
    setMetaNome(template.metaTemplateName ?? '');
    setErro(null);
  };

  const salvar = (id: string) =>
    executar(async () => {
      await api.atualizarTemplate(id, { texto, metaTemplateName: metaNome });
      setEmEdicao(null);
    });

  const pendentes = templates.filter(
    (template) => template.usadoPorAutomacao && template.status !== 'APROVADO',
  );

  return (
    <section className="card">
      <h2>Templates da Meta</h2>
      <p className="subtitle">
        Fora da janela de 24 h, só template aprovado sai. O cadastro e a
        aprovação acontecem no painel da Meta, que avisa aqui quando aprova,
        pausa ou muda a categoria. Dá para corrigir a situação na mão.
      </p>

      {pendentes.length > 0 && (
        <p className="aviso">
          {pendentes.length === 1
            ? '1 automação está parada'
            : `${pendentes.length} automações estão paradas`}{' '}
          esperando aprovação: {pendentes.map((t) => t.nome).join(', ')}. Elas
          disparam sozinhas assim que o template for marcado como aprovado.
        </p>
      )}

      {erro && <p className="erro">{erro}</p>}

      <ul className="templates">
        {templates.map((template) => (
          <li key={template.id} className="template">
            <div className="template-topo">
              <strong>{template.nome}</strong>
              <span className={`etiqueta status-${template.status.toLowerCase()}`}>
                {template.status}
              </span>
              {template.usadoPorAutomacao && (
                <span className="etiqueta">automação</span>
              )}
              <span className="subtitle">
                {template.parametros} campo(s) · {template.categoria}
              </span>
            </div>

            {template.metaMotivo && (
              <p className="aviso template-motivo">{template.metaMotivo}</p>
            )}

            {template.avisoDeCategoria && (
              <p className="aviso template-motivo">
                {template.avisoDeCategoria}
              </p>
            )}

            {emEdicao === template.id ? (
              <div className="template-edicao">
                <label htmlFor={`texto-${template.id}`}>Texto</label>
                <textarea
                  id={`texto-${template.id}`}
                  rows={3}
                  value={texto}
                  onChange={(evento) => setTexto(evento.target.value)}
                />

                <label htmlFor={`meta-${template.id}`}>Nome na Meta</label>
                <input
                  id={`meta-${template.id}`}
                  value={metaNome}
                  placeholder={template.nome}
                  onChange={(evento) => setMetaNome(evento.target.value)}
                />

                <div className="template-acoes">
                  <button disabled={ocupado} onClick={() => void salvar(template.id)}>
                    Salvar
                  </button>
                  <button
                    className="secundario"
                    onClick={() => setEmEdicao(null)}
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            ) : (
              <>
                <p className="template-texto">{template.texto}</p>
                <div className="template-acoes">
                  <label htmlFor={`status-${template.id}`} className="oculto">
                    Situação na Meta de {template.nome}
                  </label>
                  <select
                    id={`status-${template.id}`}
                    value={template.status}
                    disabled={ocupado}
                    onChange={(evento) =>
                      void executar(() =>
                        api
                          .atualizarTemplate(template.id, {
                            status: evento.target.value as StatusAprovacaoMeta,
                          })
                          .then(() => undefined),
                      )
                    }
                  >
                    {STATUS.map((status) => (
                      <option key={status} value={status}>
                        {status}
                      </option>
                    ))}
                  </select>
                  <button
                    className="secundario"
                    onClick={() => abrirEdicao(template)}
                  >
                    Editar
                  </button>
                  {!template.usadoPorAutomacao && (
                    <button
                      className="secundario"
                      disabled={ocupado}
                      onClick={() =>
                        void executar(() => api.removerTemplate(template.id))
                      }
                    >
                      Remover
                    </button>
                  )}
                </div>
              </>
            )}
          </li>
        ))}
      </ul>

      {novo ? (
        <div className="template-edicao">
          <label htmlFor="novo-nome">Nome interno</label>
          <input
            id="novo-nome"
            value={nomeNovo}
            placeholder="reativacao"
            onChange={(evento) => setNomeNovo(evento.target.value)}
          />

          <label htmlFor="novo-texto">Texto</label>
          <textarea
            id="novo-texto"
            rows={3}
            value={textoNovo}
            placeholder="Olá, {{1}}! Faz um tempo que não nos vemos."
            onChange={(evento) => setTextoNovo(evento.target.value)}
          />

          <label htmlFor="nova-categoria">Categoria</label>
          <select
            id="nova-categoria"
            value={categoriaNova}
            onChange={(evento) =>
              setCategoriaNova(evento.target.value as CategoriaTemplate)
            }
          >
            {CATEGORIAS.map((categoria) => (
              <option key={categoria} value={categoria}>
                {categoria}
              </option>
            ))}
          </select>

          <div className="template-acoes">
            <button
              disabled={ocupado || !nomeNovo || !textoNovo}
              onClick={() =>
                void executar(async () => {
                  await api.criarTemplate({
                    nome: nomeNovo,
                    texto: textoNovo,
                    categoria: categoriaNova,
                  });
                  setNovo(false);
                  setNomeNovo('');
                  setTextoNovo('');
                })
              }
            >
              Criar
            </button>
            <button className="secundario" onClick={() => setNovo(false)}>
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        <button className="secundario" onClick={() => setNovo(true)}>
          Novo template
        </button>
      )}
    </section>
  );
}
