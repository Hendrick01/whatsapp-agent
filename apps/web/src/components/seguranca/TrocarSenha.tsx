import { useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import * as api from '../../lib/api';
import { ApiError } from '../../lib/api';

/** Mesmo mínimo do servidor; repetido aqui só para avisar antes de enviar. */
const SENHA_MIN = 8;

/**
 * Troca da própria senha (Fase 14.5).
 *
 * Aparece em dois lugares: dentro do card de Segurança, para quem quiser trocar
 * quando bem entender, e sozinha na tela, bloqueando o resto, para quem recebeu
 * uma senha temporária de um admin.
 *
 * Exige a senha atual — é o que separa "trocar a própria senha" de "resetar a
 * senha de alguém", que é ação de administrador e passa por outra rota.
 */
export function TrocarSenha({ obrigatoria = false }: { obrigatoria?: boolean }) {
  const { recarregarPerfil } = useAuth();
  const [senhaAtual, setSenhaAtual] = useState('');
  const [nova, setNova] = useState('');
  const [confirmacao, setConfirmacao] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [pronto, setPronto] = useState(false);
  const [salvando, setSalvando] = useState(false);

  const trocar = async () => {
    setErro(null);

    if (nova !== confirmacao) {
      setErro('A confirmação não confere com a nova senha');
      return;
    }

    if (nova.length < SENHA_MIN) {
      setErro(`A nova senha precisa de pelo menos ${SENHA_MIN} caracteres`);
      return;
    }

    setSalvando(true);

    try {
      await api.alterarSenha(senhaAtual, nova);
      setSenhaAtual('');
      setNova('');
      setConfirmacao('');
      setPronto(true);
      // O perfil carrega `deveTrocarSenha`, que é o que solta o resto do painel.
      await recarregarPerfil();
    } catch (causa) {
      setErro(
        causa instanceof ApiError ? causa.message : 'Não foi possível trocar',
      );
    } finally {
      setSalvando(false);
    }
  };

  return (
    <section className="card">
      <h2>Senha</h2>

      {obrigatoria && (
        <p className="aviso">
          Sua senha foi definida por um administrador e vale só desta vez.
          Escolha uma nova para liberar o painel.
        </p>
      )}

      <label htmlFor="senha-atual">
        {obrigatoria ? 'Senha temporária' : 'Senha atual'}
      </label>
      <input
        id="senha-atual"
        type="password"
        autoComplete="current-password"
        value={senhaAtual}
        onChange={(evento) => {
          setSenhaAtual(evento.target.value);
          setPronto(false);
        }}
      />

      <label htmlFor="senha-nova">Nova senha</label>
      <input
        id="senha-nova"
        type="password"
        autoComplete="new-password"
        value={nova}
        onChange={(evento) => {
          setNova(evento.target.value);
          setPronto(false);
        }}
      />

      <label htmlFor="senha-confirmacao">Repita a nova senha</label>
      <input
        id="senha-confirmacao"
        type="password"
        autoComplete="new-password"
        value={confirmacao}
        onChange={(evento) => {
          setConfirmacao(evento.target.value);
          setPronto(false);
        }}
      />

      {erro && <p className="erro">{erro}</p>}
      {pronto && (
        <p className="sucesso">
          Senha trocada. As outras sessões foram encerradas.
        </p>
      )}

      <button
        onClick={() => void trocar()}
        disabled={salvando || !senhaAtual || !nova || !confirmacao}
      >
        {salvando ? 'Trocando…' : 'Trocar senha'}
      </button>
    </section>
  );
}
