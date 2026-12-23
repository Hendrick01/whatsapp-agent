import { useCallback, useEffect, useState } from 'react';
import * as api from '../../lib/api';
import { ApiError } from '../../lib/api';
import type {
  ConfiguracaoDaClinica as Configuracao,
  FeriadosDaClinica,
  HorarioAtendimento,
  JanelaAtendimento,
} from '../../types';
import { dataCompleta, datasDaTela, datasParaTela } from './datasDeFeriado';

/**
 * Rótulos das chaves por clínica (Lote 2). Chave que a API mandar e a tela
 * ainda não conhecer aparece pelo nome, em vez de sumir.
 */
const RECURSOS: Record<string, string> = {
  automacoes:
    'Automações: lembrete de horário marcado, retorno de falta, pesquisa de satisfação e aviso de conversa sem resposta',
  retornoAoAtendente:
    'Cliente que volta em até 7 dias é sugerido a quem o atendeu da última vez, se estiver online, e recebe um aviso',
  nomeDoAtendente:
    'Nome do atendente no começo de cada mensagem, em negrito (*Ana:*)',
  transcricaoDeAudio:
    'Transcrição dos áudios do cliente, visível só para a equipe. O áudio vai para o servidor de transcrição configurado (TRANSCRICAO_URL)',
};

const DIAS: Array<{ chave: string; nome: string }> = [
  { chave: '1', nome: 'Segunda' },
  { chave: '2', nome: 'Terça' },
  { chave: '3', nome: 'Quarta' },
  { chave: '4', nome: 'Quinta' },
  { chave: '5', nome: 'Sexta' },
  { chave: '6', nome: 'Sábado' },
  { chave: '7', nome: 'Domingo' },
];

const JANELA_PADRAO: JanelaAtendimento = { inicio: '08:00', fim: '18:00' };

/** Os campos de quem responde pelos dados (Lote 11), como a tela edita. */
interface FormularioDoControlador {
  razaoSocial: string;
  documento: string;
  encarregadoNome: string;
  privacidadeContato: string;
}

const CAMPOS_DO_CONTROLADOR: Array<{
  campo: keyof FormularioDoControlador;
  rotulo: string;
  dica?: string;
}> = [
  { campo: 'razaoSocial', rotulo: 'Razão social' },
  { campo: 'documento', rotulo: 'CPF ou CNPJ', dica: 'CNPJ com letras também vale' },
  { campo: 'encarregadoNome', rotulo: 'Encarregado de dados (nome)' },
  {
    campo: 'privacidadeContato',
    rotulo: 'Contato para pedidos de dados',
    dica: 'e-mail ou telefone com DDD',
  },
];

/**
 * Configuração da clínica (Fase 14.5).
 *
 * Até aqui, horário de atendimento, fuso e ids da Meta só existiam via seed ou
 * SQL — mudar o expediente exigia um desenvolvedor, e o horário manda direto no
 * comportamento do bot (ETP11).
 *
 * Feriados (Lote 1) ficam junto do horário: também são expediente.
 *
 * Os ids da Meta aparecem para ADMIN só para leitura: desde o Lote 8 quem liga
 * o WhatsApp é o operador da plataforma, porque o `phone_number_id` decide de
 * qual empresa o webhook acha que a mensagem é.
 */
export function ConfiguracaoDaClinica({ ehAdmin }: { ehAdmin: boolean }) {
  const [configuracao, setConfiguracao] = useState<Configuracao | null>(null);
  const [horario, setHorario] = useState<HorarioAtendimento>({});
  const [feriados, setFeriados] = useState<FeriadosDaClinica | null>(null);
  const [fechada, setFechada] = useState('');
  const [abre, setAbre] = useState('');
  const [fuso, setFuso] = useState('');
  const [recursos, setRecursos] = useState<Record<string, boolean>>({});
  const [controlador, setControlador] = useState<FormularioDoControlador>({
    razaoSocial: '',
    documento: '',
    encarregadoNome: '',
    privacidadeContato: '',
  });
  const [erro, setErro] = useState<string | null>(null);
  const [salvo, setSalvo] = useState(false);
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async () => {
    try {
      const atual = await api.obterConfiguracaoDaClinica();

      setConfiguracao(atual);
      setHorario(atual.horarioAtendimento);
      setFeriados(atual.feriados);
      setFechada(datasParaTela(atual.feriados.fechada));
      setAbre(datasParaTela(atual.feriados.abre));
      setFuso(atual.fusoHorario);
      setRecursos(atual.recursos);
      setControlador({
        razaoSocial: atual.controlador.razaoSocial ?? '',
        documento: atual.controlador.documento ?? '',
        encarregadoNome: atual.controlador.encarregadoNome ?? '',
        privacidadeContato: atual.controlador.contato ?? '',
      });
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha ao carregar');
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const mexer = (novo: HorarioAtendimento) => {
    setHorario(novo);
    setSalvo(false);
  };

  const alternarDia = (chave: string) => {
    const copia = { ...horario };

    if (copia[chave]) {
      delete copia[chave];
    } else {
      copia[chave] = [{ ...JANELA_PADRAO }];
    }

    mexer(copia);
  };

  const ajustarJanela = (
    chave: string,
    indice: number,
    campo: keyof JanelaAtendimento,
    valor: string,
  ) => {
    const janelas = [...(horario[chave] ?? [])];
    janelas[indice] = { ...janelas[indice], [campo]: valor };
    mexer({ ...horario, [chave]: janelas });
  };

  const marcarFeriado = (
    campo: 'nacionais' | 'carnaval' | 'corpusChristi',
    valor: boolean,
  ) => {
    setFeriados((atual) => (atual ? { ...atual, [campo]: valor } : atual));
    setSalvo(false);
  };

  const salvar = async () => {
    setErro(null);

    const datasFechada = datasDaTela(fechada);
    const datasAbre = datasDaTela(abre);
    const invalidas = [...datasFechada.invalidas, ...datasAbre.invalidas];

    // Recusa aqui, com a data como foi digitada: o servidor recusaria também,
    // mas falando de MM-DD, que não é o que a pessoa escreveu.
    if (invalidas.length > 0) {
      setErro(
        `Data inválida: ${invalidas.join(', ')}. Use DD/MM (todo ano) ou DD/MM/AAAA (uma vez só).`,
      );
      return;
    }

    setSalvando(true);

    try {
      const atualizada = await api.salvarConfiguracaoDaClinica({
        fusoHorario: fuso,
        horarioAtendimento: horario,
        ...(feriados
          ? {
              feriados: {
                ...feriados,
                fechada: datasFechada.datas,
                abre: datasAbre.datas,
              },
            }
          : {}),
        ...(ehAdmin ? { recursos, ...controlador } : {}),
      });

      setConfiguracao(atualizada);
      setControlador({
        razaoSocial: atualizada.controlador.razaoSocial ?? '',
        documento: atualizada.controlador.documento ?? '',
        encarregadoNome: atualizada.controlador.encarregadoNome ?? '',
        privacidadeContato: atualizada.controlador.contato ?? '',
      });
      setSalvo(true);
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha ao salvar');
    } finally {
      setSalvando(false);
    }
  };

  if (!configuracao) {
    return (
      <section className="card">
        <h2>Empresa</h2>
        {erro ? <p className="erro">{erro}</p> : <p className="muted">Carregando…</p>}
      </section>
    );
  }

  return (
    <section className="card">
      <h2>Empresa</h2>
      <p className="subtitle">{configuracao.nome}</p>

      {configuracao.horarioPadrao && (
        <p className="aviso">
          O horário abaixo é o padrão do sistema, não uma configuração da
          empresa. Salve para que ele passe a valer de verdade.
        </p>
      )}

      <h3>Horário de atendimento</h3>
      <p className="subtitle">
        Fora dele o bot informa quando a empresa volta e encerra a conversa. Dois
        blocos no mesmo dia servem para o intervalo de almoço.
      </p>

      <ul className="dias">
        {DIAS.map((dia) => {
          const janelas = horario[dia.chave];

          return (
            <li key={dia.chave} className="dia">
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={Boolean(janelas)}
                  onChange={() => alternarDia(dia.chave)}
                />
                {dia.nome}
              </label>

              {janelas?.map((janela, indice) => (
                <div className="janela" key={indice}>
                  <label htmlFor={`inicio-${dia.chave}-${indice}`} className="oculto">
                    Início {dia.nome} bloco {indice + 1}
                  </label>
                  <input
                    id={`inicio-${dia.chave}-${indice}`}
                    type="time"
                    value={janela.inicio}
                    onChange={(evento) =>
                      ajustarJanela(dia.chave, indice, 'inicio', evento.target.value)
                    }
                  />
                  <span className="muted">até</span>
                  <label htmlFor={`fim-${dia.chave}-${indice}`} className="oculto">
                    Fim {dia.nome} bloco {indice + 1}
                  </label>
                  <input
                    id={`fim-${dia.chave}-${indice}`}
                    type="time"
                    value={janela.fim}
                    onChange={(evento) =>
                      ajustarJanela(dia.chave, indice, 'fim', evento.target.value)
                    }
                  />
                  {janelas.length > 1 && (
                    <button
                      className="secundario"
                      aria-label={`Remover bloco ${indice + 1} de ${dia.nome}`}
                      onClick={() =>
                        mexer({
                          ...horario,
                          [dia.chave]: janelas.filter((_, i) => i !== indice),
                        })
                      }
                    >
                      −
                    </button>
                  )}
                </div>
              ))}

              {janelas && janelas.length < 2 && (
                <button
                  className="secundario"
                  onClick={() =>
                    mexer({
                      ...horario,
                      [dia.chave]: [...janelas, { inicio: '13:00', fim: '18:00' }],
                    })
                  }
                >
                  Intervalo
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {feriados && (
        <>
          <h3>Feriados</h3>
          <p className="subtitle">
            Em feriado a empresa fica fechada o dia inteiro: o bot avisa e diz
            quando ela volta, como fora do expediente.
          </p>

          <label className="checkbox">
            <input
              type="checkbox"
              checked={feriados.nacionais}
              onChange={(evento) =>
                marcarFeriado('nacionais', evento.target.checked)
              }
            />
            Fechar nos feriados nacionais
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={feriados.carnaval}
              onChange={(evento) =>
                marcarFeriado('carnaval', evento.target.checked)
              }
            />
            Fechar no Carnaval (segunda e terça)
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={feriados.corpusChristi}
              onChange={(evento) =>
                marcarFeriado('corpusChristi', evento.target.checked)
              }
            />
            Fechar em Corpus Christi
          </label>

          <label htmlFor="feriados-fechada">
            Outras datas em que a empresa fecha
          </label>
          <textarea
            id="feriados-fechada"
            rows={3}
            placeholder={'Uma por linha: 25/01 (todo ano) ou 24/12/2026 (uma vez só)'}
            value={fechada}
            onChange={(evento) => {
              setFechada(evento.target.value);
              setSalvo(false);
            }}
          />

          <label htmlFor="feriados-abre">Feriados em que a empresa abre</label>
          <textarea
            id="feriados-abre"
            rows={2}
            placeholder="Mesmo formato. Vale mais que as regras acima."
            value={abre}
            onChange={(evento) => {
              setAbre(evento.target.value);
              setSalvo(false);
            }}
          />

          {configuracao.proximosFeriados.length > 0 && (
            <>
              <p className="subtitle">Próximos dias fechados (já salvos):</p>
              <ul className="proximos-feriados">
                {configuracao.proximosFeriados.map((feriado) => (
                  <li key={feriado.data}>
                    {dataCompleta(feriado.data)} — {feriado.nome}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

      <label htmlFor="fuso">Fuso horário</label>
      <input
        id="fuso"
        value={fuso}
        onChange={(evento) => {
          setFuso(evento.target.value);
          setSalvo(false);
        }}
      />

      {ehAdmin && Object.keys(recursos).length > 0 && (
        <>
          <h3>Recursos</h3>
          <p className="subtitle">
            Liga ou desliga peças só nesta empresa, sem mexer nas outras.
          </p>
          {Object.entries(recursos).map(([nome, ligado]) => (
            <label className="checkbox" key={nome}>
              <input
                type="checkbox"
                checked={ligado}
                onChange={(evento) => {
                  setRecursos((atual) => ({
                    ...atual,
                    [nome]: evento.target.checked,
                  }));
                  setSalvo(false);
                }}
              />
              {RECURSOS[nome] ?? nome}
            </label>
          ))}
        </>
      )}

      {ehAdmin && (
        <>
          <h3>Quem responde pelos dados (LGPD)</h3>
          <p className="subtitle">
            A empresa é a controladora dos dados dos seus clientes. Estes dados
            vão na resposta a quem pedir os próprios dados.
          </p>
          {configuracao.controlador.faltando.length > 0 && (
            <p className="aviso" role="note">
              Falta: {configuracao.controlador.faltando.join(', ')}. Sem isso, a
              resposta a quem pede os próprios dados sai incompleta.
            </p>
          )}
          {CAMPOS_DO_CONTROLADOR.map(({ campo, rotulo, dica }) => (
            <div key={campo} className="campo-do-controlador">
              <label htmlFor={`controlador-${campo}`}>
                {rotulo}
                {dica && <span className="muted"> ({dica})</span>}
              </label>
              <input
                id={`controlador-${campo}`}
                value={controlador[campo]}
                onChange={(evento) => {
                  setControlador((atual) => ({
                    ...atual,
                    [campo]: evento.target.value,
                  }));
                  setSalvo(false);
                }}
              />
            </div>
          ))}
        </>
      )}

      {ehAdmin && configuracao && (
        <>
          <h3>WhatsApp da empresa</h3>
          <p className="subtitle">
            Quem liga ou troca o número é o operador da plataforma. Para mudar,
            fale com ele.
          </p>
          <p>
            Phone number ID:{' '}
            <code>{configuracao.metaPhoneNumberId ?? 'não ligado'}</code>
            <br />
            WABA ID: <code>{configuracao.metaWabaId ?? 'não ligado'}</code>
          </p>
        </>
      )}

      {erro && <p className="erro">{erro}</p>}
      {salvo && <p className="sucesso">Configuração salva.</p>}

      <button onClick={() => void salvar()} disabled={salvando}>
        {salvando ? 'Salvando…' : 'Salvar'}
      </button>
    </section>
  );
}
