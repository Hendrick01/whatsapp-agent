import { useCallback, useEffect, useState } from 'react';
import * as api from '../../lib/api';
import { ApiError } from '../../lib/api';
import type { Unidade } from '../../types';
import { escreverCoordenadas, lerCoordenadas } from './coordenadas';

/**
 * Unidades da clínica (Lote 5, item 22).
 *
 * Para quem tem mais de um endereço. Com duas ou mais ativas o bot pergunta a
 * unidade na triagem, cada uma ganha link e QR próprios e quem está ligado a
 * uma unidade (no card Equipe) vê só as conversas dela. Só a administração
 * cadastra; a supervisão vê a lista.
 */
export function UnidadesCard({ ehAdmin = false }: { ehAdmin?: boolean }) {
  const [unidades, setUnidades] = useState<Unidade[]>([]);
  const [emEdicao, setEmEdicao] = useState<string | null>(null);
  const [nome, setNome] = useState('');
  const [codigo, setCodigo] = useState('');
  const [endereco, setEndereco] = useState('');
  const [coordenadas, setCoordenadas] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    try {
      setUnidades(await api.listarUnidades());
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha ao carregar');
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const limpar = () => {
    setEmEdicao(null);
    setNome('');
    setCodigo('');
    setEndereco('');
    setCoordenadas('');
  };

  const executar = async (acao: () => Promise<unknown>) => {
    setErro(null);
    setOcupado(true);

    try {
      await acao();
      limpar();
      await carregar();
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha na operação');
    } finally {
      setOcupado(false);
    }
  };

  const salvar = () => {
    const ponto = lerCoordenadas(coordenadas);

    if (ponto === 'invalido') {
      setErro(
        'Cole as coordenadas como o Google Maps copia, por exemplo -23.5505, -46.6333',
      );
      return;
    }

    const dados = {
      nome,
      codigo,
      endereco: endereco.trim() === '' ? null : endereco,
      latitude: ponto?.latitude ?? null,
      longitude: ponto?.longitude ?? null,
    };

    void executar(() =>
      emEdicao
        ? api.atualizarUnidade(emEdicao, dados)
        : api.criarUnidade(dados),
    );
  };

  const ativas = unidades.filter((unidade) => unidade.ativa).length;

  return (
    <section className="card">
      <h2>Unidades</h2>
      <p className="subtitle">
        Para clínica com mais de um endereço. Com duas ou mais ativas, o bot
        pergunta a unidade na triagem (ou acha a mais perto pela localização que
        o paciente manda), cada unidade ganha link e QR próprios (no card QR
        para divulgação) e quem está ligado a uma unidade, no card Equipe, vê
        só as conversas dela.
      </p>

      {erro && <p className="erro">{erro}</p>}

      {unidades.length > 0 && ativas < 2 && (
        <p className="subtitle">
          Com menos de duas unidades ativas nada muda: o bot não pergunta e
          todos veem todas as conversas.
        </p>
      )}

      <ul className="templates">
        {unidades.map((unidade) => (
          <li key={unidade.id} className="template">
            <div className="template-topo">
              <strong>{unidade.nome}</strong>
              <span className="etiqueta">código {unidade.codigo}</span>
              {!unidade.ativa && <span className="etiqueta">desativada</span>}
              {unidade.latitude === null && (
                <span className="etiqueta">sem ponto no mapa</span>
              )}
            </div>
            {unidade.endereco && (
              <p className="template-texto">{unidade.endereco}</p>
            )}
            {ehAdmin && (
              <div className="template-acoes">
                <button
                  className="secundario"
                  onClick={() => {
                    setEmEdicao(unidade.id);
                    setNome(unidade.nome);
                    setCodigo(unidade.codigo);
                    setEndereco(unidade.endereco ?? '');
                    setCoordenadas(escreverCoordenadas(unidade));
                    setErro(null);
                  }}
                >
                  Editar {unidade.nome}
                </button>
                <button
                  className="secundario"
                  disabled={ocupado}
                  onClick={() =>
                    void executar(() =>
                      api.atualizarUnidade(unidade.id, {
                        ativa: !unidade.ativa,
                      }),
                    )
                  }
                >
                  {unidade.ativa ? 'Desativar' : 'Reativar'} {unidade.nome}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {unidades.length === 0 && (
        <p className="subtitle">Nenhuma unidade cadastrada.</p>
      )}

      {ehAdmin && (
        <div className="template-edicao">
          <h3>{emEdicao ? 'Editar unidade' : 'Nova unidade'}</h3>

          <label htmlFor="unidade-nome">
            Nome (aparece na lista do WhatsApp)
          </label>
          <input
            id="unidade-nome"
            value={nome}
            placeholder="Unidade Centro"
            maxLength={24}
            onChange={(evento) => setNome(evento.target.value)}
          />

          <label htmlFor="unidade-codigo">
            Código (vai no link da unidade)
          </label>
          <input
            id="unidade-codigo"
            value={codigo}
            placeholder="centro"
            maxLength={20}
            onChange={(evento) => setCodigo(evento.target.value)}
          />

          <label htmlFor="unidade-endereco">Endereço</label>
          <input
            id="unidade-endereco"
            value={endereco}
            placeholder="Rua Augusta, 100 – Consolação"
            maxLength={72}
            onChange={(evento) => setEndereco(evento.target.value)}
          />

          <label htmlFor="unidade-coordenadas">
            Ponto no mapa (no Google Maps, botão direito no lugar e clique nos
            números)
          </label>
          <input
            id="unidade-coordenadas"
            value={coordenadas}
            placeholder="-23.5505, -46.6333"
            onChange={(evento) => setCoordenadas(evento.target.value)}
          />

          <div className="template-acoes">
            <button
              disabled={ocupado || !nome.trim() || !codigo.trim()}
              onClick={salvar}
            >
              {emEdicao ? 'Salvar' : 'Adicionar'}
            </button>
            {emEdicao && (
              <button className="secundario" onClick={limpar}>
                Cancelar
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
