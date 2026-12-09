import { useState, type FormEvent } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { ApiError } from '../lib/api';

/**
 * Login em duas telas. A segunda so aparece para quem tem 2FA ativo (ETP15): o
 * servidor devolve um desafio de 5 minutos no lugar da sessao, e e ele que a
 * tela guarda — nunca a senha, que nao precisa ser digitada de novo.
 */
export function LoginForm() {
  const { entrar, concluirSegundoFator } = useAuth();
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [desafio, setDesafio] = useState<string | null>(null);
  const [codigo, setCodigo] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const traduzir = (causa: unknown) =>
    setErro(
      causa instanceof ApiError
        ? causa.message
        : 'Nao foi possivel conectar a API',
    );

  const enviar = async (evento: FormEvent) => {
    evento.preventDefault();
    setErro(null);
    setEnviando(true);

    try {
      const pendente = await entrar(email, senha);

      if (pendente) {
        setDesafio(pendente.desafio);
      }
    } catch (causa) {
      traduzir(causa);
    } finally {
      setEnviando(false);
    }
  };

  const enviarCodigo = async (evento: FormEvent) => {
    evento.preventDefault();
    setErro(null);
    setEnviando(true);

    try {
      await concluirSegundoFator(desafio ?? '', codigo);
    } catch (causa) {
      traduzir(causa);
      setCodigo('');
    } finally {
      setEnviando(false);
    }
  };

  if (desafio) {
    return (
      <div className="tela-login">
        <form className="card login" onSubmit={enviarCodigo}>
          <h1>Verificação em duas etapas</h1>
          <p className="subtitle">
            Digite o código do seu aplicativo autenticador. Perdeu o celular?
            Use um dos códigos de recuperação.
          </p>

          <label htmlFor="codigo">Código</label>
          <input
            id="codigo"
            // `text` e nao `number`: o codigo de recuperacao tem letras e hifen,
            // e um campo numerico esconderia essa saida de quem mais precisa.
            type="text"
            inputMode="text"
            autoComplete="one-time-code"
            autoFocus
            value={codigo}
            onChange={(evento) => setCodigo(evento.target.value)}
            required
          />

          {erro && <p className="erro">{erro}</p>}

          <button type="submit" disabled={enviando}>
            {enviando ? 'Conferindo…' : 'Confirmar'}
          </button>
          <button
            type="button"
            className="secundario"
            onClick={() => {
              setDesafio(null);
              setCodigo('');
              setErro(null);
            }}
          >
            Voltar
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="tela-login">
      <form className="card login" onSubmit={enviar}>
        <h1>Agente de WhatsApp</h1>
        <p className="subtitle">Entre com sua conta da empresa</p>

        <label htmlFor="email">E-mail</label>
        <input
          id="email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(evento) => setEmail(evento.target.value)}
          required
        />

        <label htmlFor="senha">Senha</label>
        <input
          id="senha"
          type="password"
          autoComplete="current-password"
          value={senha}
          onChange={(evento) => setSenha(evento.target.value)}
          required
        />

        {erro && <p className="erro">{erro}</p>}

        <button type="submit" disabled={enviando}>
          {enviando ? 'Entrando…' : 'Entrar'}
        </button>
      </form>
    </div>
  );
}
