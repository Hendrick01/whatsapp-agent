import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import * as api from '../../lib/api';
import { ApiError } from '../../lib/api';
import type { CadastroDeSegundoFator, SituacaoDoSegundoFator } from '../../types';

/**
 * Verificacao em duas etapas (ETP15).
 *
 * A tela e a mesma em dois contextos: dentro do painel, para quem quiser ligar
 * o 2FA por conta propria, e sozinha na tela, bloqueando o resto, para o gestor
 * que ainda nao ativou o obrigatorio. Repetir o fluxo em dois lugares so criaria
 * duas versoes do mesmo formulario para divergirem depois.
 */
export function Seguranca({ bloqueante = false }: { bloqueante?: boolean }) {
  const { recarregarPerfil, renovarAcesso } = useAuth();
  const [situacao, setSituacao] = useState<SituacaoDoSegundoFator | null>(null);
  const [cadastro, setCadastro] = useState<CadastroDeSegundoFator | null>(null);
  const [codigo, setCodigo] = useState('');
  const [senha, setSenha] = useState('');
  const [codigosDeRecuperacao, setCodigos] = useState<string[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    try {
      setSituacao(await api.situacaoDoSegundoFator());
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha ao carregar');
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const executar = async (acao: () => Promise<void>) => {
    setErro(null);
    setOcupado(true);

    try {
      await acao();
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha na operação');
    } finally {
      setOcupado(false);
    }
  };

  const iniciar = () =>
    executar(async () => {
      setCadastro(await api.iniciarSegundoFator());
      setCodigos(null);
    });

  const ativar = () =>
    executar(async () => {
      const { codigosDeRecuperacao: novos } = await api.ativarSegundoFator(codigo);
      setCodigos(novos);
      setCadastro(null);
      setCodigo('');
      await carregar();
      // Na tela bloqueante, reler o perfil aqui abriria o painel na hora e
      // levaria embora os codigos de recuperacao, que so aparecem uma vez. La
      // quem decide seguir e a pessoa, em `abrirPainel` (Lote 17).
      if (!bloqueante) await recarregarPerfil();
    });

  const abrirPainel = () => executar(renovarAcesso);

  const desativar = () =>
    executar(async () => {
      await api.desativarSegundoFator(senha);
      setSenha('');
      setCodigos(null);
      await carregar();
      await recarregarPerfil();
    });

  const renovarCodigos = () =>
    executar(async () => {
      const { codigosDeRecuperacao: novos } =
        await api.renovarCodigosDeRecuperacao();
      setCodigos(novos);
      await carregar();
    });

  // Ativada nesta tela (ha codigos) ou em outra aba (so a situacao diz).
  const podeAbrirPainel =
    bloqueante && (situacao?.ativo === true || codigosDeRecuperacao !== null);

  return (
    <section className="card">
      <h2>Verificação em duas etapas</h2>

      {bloqueante && !podeAbrirPainel && (
        <p className="aviso">
          Seu perfil exige verificação em duas etapas. Ative para liberar o
          restante do painel.
        </p>
      )}

      {situacao && (
        <p className="subtitle">
          {situacao.ativo
            ? `Ativa · ${situacao.codigosRestantes} código(s) de recuperação disponível(is)`
            : 'Desativada'}
        </p>
      )}

      {erro && <p className="erro">{erro}</p>}

      {situacao && !situacao.ativo && !cadastro && !podeAbrirPainel && (
        <button onClick={() => void iniciar()} disabled={ocupado}>
          Ativar com aplicativo autenticador
        </button>
      )}

      {cadastro && (
        <div className="cadastro-2fa">
          <p>
            Leia o QR code no Google Authenticator, Microsoft Authenticator ou
            equivalente e digite o código que aparecer.
          </p>
          <img src={cadastro.qrCode} alt="QR code da verificação em duas etapas" />
          <p className="subtitle">
            Não consegue ler o QR? Cadastre manualmente a chave{' '}
            <code>{cadastro.segredo}</code>
          </p>

          <label htmlFor="codigo-2fa">Código do aplicativo</label>
          <input
            id="codigo-2fa"
            type="text"
            inputMode="numeric"
            value={codigo}
            onChange={(evento) => setCodigo(evento.target.value)}
          />

          <button onClick={() => void ativar()} disabled={ocupado || !codigo}>
            Confirmar e ativar
          </button>
          <button
            className="secundario"
            onClick={() => setCadastro(null)}
            disabled={ocupado}
          >
            Cancelar
          </button>
        </div>
      )}

      {codigosDeRecuperacao && (
        <div className="codigos-recuperacao">
          <p>
            <strong>Guarde estes códigos agora.</strong> Cada um serve uma única
            vez, para entrar sem o celular. Eles não voltam a ser exibidos.
          </p>
          <ul>
            {codigosDeRecuperacao.map((item) => (
              <li key={item}>
                <code>{item}</code>
              </li>
            ))}
          </ul>
        </div>
      )}

      {podeAbrirPainel && (
        <button onClick={() => void abrirPainel()} disabled={ocupado}>
          {codigosDeRecuperacao
            ? 'Já guardei os códigos, abrir o painel'
            : 'Abrir o painel'}
        </button>
      )}

      {/* Fora da tela bloqueante: a sessao restrita nao alcanca estas acoes. */}
      {situacao?.ativo && !bloqueante && (
        <div className="acoes-2fa">
          <button
            className="secundario"
            onClick={() => void renovarCodigos()}
            disabled={ocupado}
          >
            Gerar novos códigos de recuperação
          </button>

          <label htmlFor="senha-2fa">Senha (para desativar)</label>
          <input
            id="senha-2fa"
            type="password"
            autoComplete="current-password"
            value={senha}
            onChange={(evento) => setSenha(evento.target.value)}
          />
          <button
            className="perigo"
            onClick={() => void desativar()}
            disabled={ocupado || !senha}
          >
            Desativar verificação em duas etapas
          </button>
        </div>
      )}
    </section>
  );
}
