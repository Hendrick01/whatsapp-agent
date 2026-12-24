import {
  type FormEvent,
  Fragment,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import {
  ApiError,
  atualizarNaEquipe,
  cadastrarNaEquipe,
  liberarBloqueioDeUsuario,
  listarEquipe,
  listarUnidades,
  resetarSenhaDeUsuario,
} from '../lib/api';
import type { PapelUsuario, Unidade, UsuarioDaEquipe } from '../types';
import { O_QUE_O_PAPEL_FAZ, ROTULO_DO_PAPEL } from '../lib/papeis';

interface SenhaEntregue {
  email: string;
  senha: string;
}

/** O que o cadastro e a edição preenchem. */
interface DadosDaPessoa {
  nome: string;
  email: string;
  papel: PapelUsuario;
  unidadeIds: string[];
}

const PESSOA_EM_BRANCO: DadosDaPessoa = {
  nome: '',
  email: '',
  papel: 'ATENDENTE',
  unidadeIds: [],
};

const faltaPreencher = (dados: DadosDaPessoa): boolean =>
  dados.nome.trim().length < 2 || !dados.email.trim();

/** Visivel para ADMIN e SUPERVISOR — a lista completa vira tela propria na Fase 7. */
export function UsuariosCard({
  ehAdmin = false,
  meuId,
  aoMudarMeuCadastro,
}: {
  ehAdmin?: boolean;
  /** Quem está logado: não se desativa nem muda a própria função (Lote 16). */
  meuId?: string;
  /** O nome de quem está logado aparece no topo do painel. */
  aoMudarMeuCadastro?: () => void;
}) {
  const [usuarios, setUsuarios] = useState<UsuarioDaEquipe[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [resetado, setResetado] = useState<SenhaEntregue | null>(null);
  const [nova, setNova] = useState(PESSOA_EM_BRANCO);
  const [cadastrada, setCadastrada] = useState<SenhaEntregue | null>(null);
  const [cadastrando, setCadastrando] = useState(false);
  const [erroDoCadastro, setErroDoCadastro] = useState<string | null>(null);
  const [unidades, setUnidades] = useState<Unidade[]>([]);
  /** A pessoa aberta para editar ou para confirmar a desativação (Lote 16). */
  const [aberta, setAberta] = useState<{
    id: string;
    modo: 'editar' | 'desativar';
  } | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [feito, setFeito] = useState<string | null>(null);
  const avisos = useRef<HTMLDivElement>(null);

  // O aviso sai no topo do card: numa equipe grande, quem clicou lá embaixo não
  // veria o resultado (Lote 16).
  useEffect(() => {
    if (feito || erro) avisos.current?.scrollIntoView({ block: 'nearest' });
  }, [feito, erro]);

  const carregar = useCallback(
    () =>
      listarEquipe()
        .then(setUsuarios)
        .catch((causa) => setErro(String(causa))),
    [],
  );

  const traduzir = (causa: unknown, padrao: string) =>
    setErro(causa instanceof ApiError ? causa.message : padrao);

  /**
   * Reset de senha (Fase 14.5). Fecha o caso mais comum de gente travada: quem
   * esqueceu a senha ficava dependendo de alguem mexer no banco. A senha e
   * gerada no servidor e aparece uma unica vez — quem reseta entrega por um
   * canal seguro, e o usuario e obrigado a troca-la no proximo acesso.
   */
  const resetar = async (usuario: UsuarioDaEquipe) => {
    setErro(null);
    setFeito(null);

    try {
      const { senhaTemporaria } = await resetarSenhaDeUsuario(usuario.id);
      setResetado({ email: usuario.email, senha: senhaTemporaria });
    } catch (causa) {
      traduzir(causa, 'Falha ao resetar');
    }
  };

  /**
   * Cadastro de quem vai usar o painel (Lote 15). A senha segue o reset: o
   * servidor gera, a tela mostra uma vez e a pessoa troca no primeiro acesso.
   */
  const cadastrar = async (evento: FormEvent) => {
    evento.preventDefault();
    setErroDoCadastro(null);
    setCadastrando(true);

    try {
      const { usuario, senhaTemporaria } = await cadastrarNaEquipe({
        nome: nova.nome.trim(),
        email: nova.email.trim(),
        papel: nova.papel,
        // Admin vê todas as unidades: marcação feita antes de trocar o papel
        // não vai junto.
        unidadeIds: nova.papel === 'ADMIN' ? [] : nova.unidadeIds,
      });
      setCadastrada({ email: usuario.email, senha: senhaTemporaria });
      setNova(PESSOA_EM_BRANCO);
      await carregar();
    } catch (causa) {
      setErroDoCadastro(
        causa instanceof ApiError ? causa.message : 'Falha ao cadastrar',
      );
    } finally {
      setCadastrando(false);
    }
  };

  /**
   * Libera quem o limite de tentativas barrou (Fase 14.5, item 5). Existe
   * porque esperar o bloqueio vencer com paciente na fila nao e resposta — e
   * porque quem errou a senha nao consegue distinguir "errei" de "fui barrado"
   * sem alguem olhando esta lista.
   */
  const liberar = async (usuario: UsuarioDaEquipe) => {
    setErro(null);
    setFeito(null);

    try {
      await liberarBloqueioDeUsuario(usuario.id);
      await carregar();
    } catch (causa) {
      traduzir(causa, 'Falha ao liberar o acesso');
    }
  };

  const abrir = (id: string, modo: 'editar' | 'desativar') => {
    setErro(null);
    setFeito(null);
    setAberta({ id, modo });
  };

  /**
   * Corrige, desativa ou reativa alguém (Lote 16). A recusa sobe para o
   * formulário aberto mostrar do lado do que foi digitado.
   */
  const alterar = async (
    usuario: UsuarioDaEquipe,
    dados: Parameters<typeof atualizarNaEquipe>[1],
    resultado: string,
  ) => {
    setErro(null);
    setFeito(null);
    setSalvando(true);

    try {
      const { conversasDevolvidas } = await atualizarNaEquipe(
        usuario.id,
        dados,
      );
      setAberta(null);
      setFeito(`${resultado}${fraseDasConversas(conversasDevolvidas)}`);
      if (usuario.id === meuId) aoMudarMeuCadastro?.();
      await carregar();
    } finally {
      setSalvando(false);
    }
  };

  /** Desativar e reativar não têm formulário: a recusa aparece no topo. */
  const mudarAcesso = (usuario: UsuarioDaEquipe, ativo: boolean) =>
    alterar(
      usuario,
      { ativo },
      `Acesso de ${usuario.nome} ${ativo ? 'reativado' : 'desativado'}.`,
    ).catch((causa: unknown) => traduzir(causa, 'Falha ao mudar o acesso'));

  useEffect(() => {
    void carregar();
    // Sem unidades (ou sem permissão para lê-las) o card fica como antes.
    listarUnidades()
      .then(setUnidades)
      .catch(() => setUnidades([]));
  }, [carregar]);

  const comUnidades = unidades.length >= 2;
  const nomesDasUnidades = (usuario: UsuarioDaEquipe): string => {
    if (usuario.papel === 'ADMIN') {
      return 'todas (administração)';
    }

    const nomes = unidades
      .filter((unidade) => usuario.unidadeIds.includes(unidade.id))
      .map((unidade) => unidade.nome);

    return nomes.length > 0 ? nomes.join(', ') : 'todas';
  };

  return (
    <section className="card">
      <h2>Equipe</h2>

      <div ref={avisos}>
        {erro && <p className="erro">{erro}</p>}
        {feito && (
          <p className="sucesso" role="status">
            {feito}
          </p>
        )}
      </div>
      {!usuarios && !erro && <p className="muted">Carregando…</p>}

      {resetado && (
        <SenhaTemporaria {...resetado} aoAnotar={() => setResetado(null)} />
      )}

      {usuarios?.map((usuario) => (
        <Fragment key={usuario.id}>
          <div className="check pessoa">
            <span>
              {usuario.nome} <span className="muted">· {usuario.email}</span>
              {comUnidades && (
                <span className="muted">
                  {' '}
                  · Unidades: {nomesDasUnidades(usuario)}
                </span>
              )}
            </span>
            <span className="badge">
              <span className={`dot ${usuario.ativo ? 'up' : 'down'}`} />
              {ROTULO_DO_PAPEL[usuario.papel]}
              {!usuario.ativo && <span className="etiqueta">desativado</span>}
              {usuario.deveTrocarSenha && (
                <span className="etiqueta">senha temporária</span>
              )}
              {usuario.bloqueadoPorSegundos > 0 && (
                <span className="etiqueta">
                  bloqueado por {minutos(usuario.bloqueadoPorSegundos)} min
                </span>
              )}
            </span>
            <div className="pessoa-acoes">
              {usuario.bloqueadoPorSegundos > 0 && (
                <button
                  className="secundario"
                  onClick={() => void liberar(usuario)}
                >
                  Liberar acesso
                </button>
              )}
              {ehAdmin && usuario.ativo && (
                <button
                  className="secundario"
                  onClick={() => void resetar(usuario)}
                >
                  Resetar senha
                </button>
              )}
              {ehAdmin && (
                <button
                  className="secundario"
                  aria-label={`Editar ${usuario.nome}`}
                  onClick={() => abrir(usuario.id, 'editar')}
                >
                  Editar
                </button>
              )}
              {ehAdmin && usuario.id !== meuId && (
                <button
                  className="secundario"
                  aria-label={`${usuario.ativo ? 'Desativar' : 'Reativar'} ${usuario.nome}`}
                  disabled={salvando}
                  onClick={() =>
                    usuario.ativo
                      ? abrir(usuario.id, 'desativar')
                      : void mudarAcesso(usuario, true)
                  }
                >
                  {usuario.ativo ? 'Desativar' : 'Reativar'}
                </button>
              )}
            </div>
          </div>
          {aberta?.id === usuario.id && aberta.modo === 'editar' && (
            <EdicaoDaPessoa
              usuario={usuario}
              ehVoce={usuario.id === meuId}
              unidades={comUnidades ? unidades : []}
              aoSalvar={(dados) =>
                alterar(
                  usuario,
                  dados,
                  `Cadastro de ${dados.nome ?? usuario.nome} salvo.`,
                )
              }
              aoCancelar={() => setAberta(null)}
            />
          )}
          {aberta?.id === usuario.id && aberta.modo === 'desativar' && (
            <div className="concessao confirmacao-perigosa" role="alert">
              <p>
                <strong>Desativar o acesso de {usuario.nome}?</strong> A pessoa
                sai do painel agora e não consegue mais entrar. As conversas que
                estiverem com ela voltam para a fila. O histórico continua
                guardado, e dá para reativar depois.
              </p>
              <button
                className="perigo"
                disabled={salvando}
                onClick={() => void mudarAcesso(usuario, false)}
              >
                Desativar acesso
              </button>{' '}
              <button className="secundario" onClick={() => setAberta(null)}>
                Cancelar
              </button>
            </div>
          )}
        </Fragment>
      ))}

      {ehAdmin && (
        <form className="template-edicao" onSubmit={(e) => void cadastrar(e)}>
          <h3>Nova pessoa</h3>

          <CamposDaPessoa
            dados={nova}
            unidades={comUnidades ? unidades : []}
            aoMudar={setNova}
          />

          {erroDoCadastro && <p className="erro">{erroDoCadastro}</p>}

          <div className="template-acoes">
            <button
              type="submit"
              disabled={cadastrando || faltaPreencher(nova)}
            >
              Cadastrar
            </button>
          </div>
        </form>
      )}

      {/* Embaixo do formulário, onde a pessoa acabou de clicar. */}
      {cadastrada && (
        <SenhaTemporaria
          {...cadastrada}
          pessoasNaLista={usuarios?.length}
          aoAnotar={() => setCadastrada(null)}
        />
      )}
    </section>
  );
}

/** Nome, e-mail, função e unidades: os mesmos no cadastro e na edição. */
function CamposDaPessoa({
  dados,
  unidades,
  acessoTravado = false,
  aoMudar,
}: {
  dados: DadosDaPessoa;
  /** Vazia quando a empresa não tem duas ou mais unidades. */
  unidades: Unidade[];
  /** No próprio cadastro, e-mail e função só mudam por outro administrador. */
  acessoTravado?: boolean;
  aoMudar: (dados: DadosDaPessoa) => void;
}) {
  const id = useId();

  const alternarUnidade = (unidadeId: string) =>
    aoMudar({
      ...dados,
      unidadeIds: dados.unidadeIds.includes(unidadeId)
        ? dados.unidadeIds.filter((atual) => atual !== unidadeId)
        : [...dados.unidadeIds, unidadeId],
    });

  return (
    <>
      <label htmlFor={`${id}-nome`}>Nome</label>
      <input
        id={`${id}-nome`}
        type="text"
        value={dados.nome}
        maxLength={120}
        autoComplete="off"
        onChange={(e) => aoMudar({ ...dados, nome: e.target.value })}
      />

      <label htmlFor={`${id}-email`}>
        E-mail (é com ele que a pessoa entra)
      </label>
      <input
        id={`${id}-email`}
        type="email"
        value={dados.email}
        autoComplete="off"
        disabled={acessoTravado}
        onChange={(e) => aoMudar({ ...dados, email: e.target.value })}
      />

      <label htmlFor={`${id}-papel`}>Função</label>
      <select
        id={`${id}-papel`}
        value={dados.papel}
        aria-describedby={`${id}-papel-dica`}
        disabled={acessoTravado}
        onChange={(e) =>
          aoMudar({ ...dados, papel: e.target.value as PapelUsuario })
        }
      >
        {O_QUE_O_PAPEL_FAZ.map(({ papel }) => (
          <option key={papel} value={papel}>
            {ROTULO_DO_PAPEL[papel]}
          </option>
        ))}
      </select>
      <p className="subtitle" id={`${id}-papel-dica`}>
        {acessoTravado
          ? 'O seu e-mail e a sua função só mudam por outro administrador.'
          : O_QUE_O_PAPEL_FAZ.find(({ papel }) => papel === dados.papel)?.faz}
      </p>

      {/* Admin vê todas as unidades sempre: não há o que marcar. */}
      {unidades.length > 0 && dados.papel !== 'ADMIN' && (
        <fieldset className="template-edicao">
          <legend>Unidades que a pessoa atende</legend>
          <p className="subtitle">
            Nenhuma marcada = todas. Com alguma, vê só as conversas dessas
            unidades e as que ainda não têm unidade.
          </p>
          {unidades.map((unidade) => (
            <label className="checkbox" key={unidade.id}>
              <input
                type="checkbox"
                checked={dados.unidadeIds.includes(unidade.id)}
                onChange={() => alternarUnidade(unidade.id)}
              />
              {unidade.nome}
              {!unidade.ativa && ' (desativada)'}
            </label>
          ))}
        </fieldset>
      )}
    </>
  );
}

/** Correção do cadastro de quem já está na equipe (Lote 16). */
function EdicaoDaPessoa({
  usuario,
  ehVoce,
  unidades,
  aoSalvar,
  aoCancelar,
}: {
  usuario: UsuarioDaEquipe;
  ehVoce: boolean;
  unidades: Unidade[];
  aoSalvar: (dados: Partial<DadosDaPessoa>) => Promise<void>;
  aoCancelar: () => void;
}) {
  const [dados, setDados] = useState<DadosDaPessoa>({
    nome: usuario.nome,
    email: usuario.email,
    papel: usuario.papel,
    unidadeIds: usuario.unidadeIds,
  });
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const email = dados.email.trim().toLowerCase();
  const mudouEmail = email !== usuario.email;
  const deixaDeAtender =
    dados.papel === 'DENTISTA' && usuario.papel !== 'DENTISTA';

  const salvar = async (evento: FormEvent) => {
    evento.preventDefault();

    // Só o que mudou: mandar a própria função, mesmo igual, o servidor recusa.
    const mudancas: Partial<DadosDaPessoa> = {
      ...(dados.nome.trim() !== usuario.nome ? { nome: dados.nome.trim() } : {}),
      ...(mudouEmail ? { email } : {}),
      ...(dados.papel !== usuario.papel ? { papel: dados.papel } : {}),
      ...(unidades.length > 0 &&
      dados.papel !== 'ADMIN' &&
      !mesmasUnidades(dados.unidadeIds, usuario.unidadeIds)
        ? { unidadeIds: dados.unidadeIds }
        : {}),
    };

    if (Object.keys(mudancas).length === 0) {
      aoCancelar();
      return;
    }

    setErro(null);
    setSalvando(true);

    try {
      await aoSalvar(mudancas);
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha ao salvar');
      setSalvando(false);
    }
  };

  return (
    <form
      className="template-edicao pessoa-edicao"
      aria-label={`Editar ${usuario.nome}`}
      onSubmit={(e) => void salvar(e)}
    >
      <CamposDaPessoa
        dados={dados}
        unidades={unidades}
        acessoTravado={ehVoce}
        aoMudar={setDados}
      />

      {mudouEmail && email && (
        <p className="subtitle">
          A pessoa passa a entrar com o e-mail novo. A senha continua a mesma.
        </p>
      )}
      {deixaDeAtender && (
        <p className="subtitle">
          Ao salvar, as conversas que estiverem com esta pessoa voltam para a
          fila.
        </p>
      )}
      {erro && <p className="erro">{erro}</p>}

      <div className="template-acoes">
        <button type="submit" disabled={salvando || faltaPreencher(dados)}>
          Salvar
        </button>
        <button type="button" className="secundario" onClick={aoCancelar}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

const mesmasUnidades = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((id) => b.includes(id));

const fraseDasConversas = (quantas: number): string => {
  if (quantas === 0) return '';

  return quantas === 1
    ? ' 1 conversa voltou para a fila.'
    : ` ${quantas} conversas voltaram para a fila.`;
};

/** Senha gerada no servidor, do reset ou do cadastro: aparece uma vez só. */
function SenhaTemporaria({
  email,
  senha,
  pessoasNaLista,
  aoAnotar,
}: SenhaEntregue & { pessoasNaLista?: number; aoAnotar: () => void }) {
  const caixa = useRef<HTMLDivElement>(null);

  // Só aparece uma vez: rola até ela, para ninguém sair sem ver. De novo quando
  // a lista cresce, porque a linha nova, acima, empurra a caixa para baixo.
  useEffect(() => {
    caixa.current?.scrollIntoView({ block: 'nearest' });
  }, [senha, pessoasNaLista]);

  return (
    <div className="concessao" role="status" ref={caixa}>
      <p>
        <strong>Senha temporária de {email}.</strong> Ela aparece uma única vez
        e vale só até a pessoa trocá-la no próximo acesso. Entregue por um canal
        seguro.
      </p>
      <p>
        <code>{senha}</code>
      </p>
      <button type="button" className="secundario" onClick={aoAnotar}>
        Já anotei
      </button>
    </div>
  );
}

/** Mesmo arredondamento da mensagem do servidor, para os dois nao brigarem. */
const minutos = (segundos: number): number =>
  Math.max(1, Math.ceil(segundos / 60));
