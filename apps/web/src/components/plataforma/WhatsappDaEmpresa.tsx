import { useState } from 'react';
import * as api from '../../lib/api';
import { ApiError } from '../../lib/api';
import type { EmpresaDaPlataforma, ItemDaConferencia } from '../../types';

const ROTULO_DO_NIVEL: Record<ItemDaConferencia['nivel'], string> = {
  ok: 'OK',
  info: 'Info',
  aviso: 'Aviso',
  erro: 'Erro',
};

/**
 * WhatsApp de uma empresa, ligado pelo operador (Lote 8).
 *
 * O token so vai: o campo comeca sempre vazio e a API nunca o devolve. Vazio
 * no salvar mantem o que estiver; para a empresa voltar ao token da
 * plataforma, a caixa de remover.
 */
export function WhatsappDaEmpresa({
  empresa,
  aoSalvar,
  aoFechar,
}: {
  empresa: EmpresaDaPlataforma;
  aoSalvar: (atualizada: EmpresaDaPlataforma) => void;
  aoFechar: () => void;
}) {
  const [phoneNumberId, setPhoneNumberId] = useState(
    empresa.whatsapp.phoneNumberId ?? '',
  );
  const [wabaId, setWabaId] = useState(empresa.whatsapp.wabaId ?? '');
  const [token, setToken] = useState('');
  const [removerToken, setRemoverToken] = useState(false);
  const [itens, setItens] = useState<ItemDaConferencia[] | null>(null);
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const executar = async (acao: () => Promise<void>) => {
    setErro(null);
    setMensagem(null);
    setOcupado(true);

    try {
      await acao();
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha na operação');
    } finally {
      setOcupado(false);
    }
  };

  const salvar = () =>
    executar(async () => {
      const atualizada = await api.ligarWhatsappDaEmpresa(empresa.id, {
        phoneNumberId: phoneNumberId.trim() || null,
        wabaId: wabaId.trim() || null,
        ...(token.trim() ? { accessToken: token.trim() } : {}),
        ...(removerToken ? { removerToken: true } : {}),
      });

      setToken('');
      setRemoverToken(false);
      setItens(null);
      setMensagem('WhatsApp salvo.');
      aoSalvar(atualizada);
    });

  const conferir = () =>
    executar(async () => {
      setItens(await api.conferirWhatsappDaEmpresa(empresa.id));
    });

  const alternarLadoALado = (ligado: boolean) =>
    executar(async () => {
      const atualizada = await api.definirLadoALado(empresa.id, ligado);

      setMensagem(
        ligado
          ? 'Lado a lado ligado: daqui só sai o que a equipe enviar.'
          : 'Lado a lado desligado: o bot volta a atender.',
      );
      aoSalvar(atualizada);
    });

  return (
    <section className="card">
      <h2>WhatsApp de {empresa.nome}</h2>
      <p className="subtitle">
        O webhook descobre de quem é a mensagem pelo phone number ID, e as
        respostas saem por ele. O token fica cifrado e não volta para a tela.
      </p>

      <label htmlFor="whatsapp-phone">Phone number ID</label>
      <input
        id="whatsapp-phone"
        inputMode="numeric"
        value={phoneNumberId}
        onChange={(evento) => setPhoneNumberId(evento.target.value)}
      />

      <label htmlFor="whatsapp-waba">WABA ID</label>
      <input
        id="whatsapp-waba"
        inputMode="numeric"
        value={wabaId}
        onChange={(evento) => setWabaId(evento.target.value)}
      />

      <label htmlFor="whatsapp-token">Token da Meta</label>
      <input
        id="whatsapp-token"
        type="password"
        autoComplete="off"
        value={token}
        disabled={removerToken}
        onChange={(evento) => setToken(evento.target.value)}
        placeholder={
          empresa.whatsapp.tokenProprio
            ? 'Token próprio salvo: cole outro para trocar'
            : 'Vazio: usa o token da plataforma'
        }
      />

      {empresa.whatsapp.tokenProprio && (
        <label className="checkbox">
          <input
            type="checkbox"
            checked={removerToken}
            onChange={(evento) => {
              setRemoverToken(evento.target.checked);
              setToken('');
            }}
          />{' '}
          Voltar a usar o token da plataforma
        </label>
      )}

      <div className="plataforma-acoes">
        <button onClick={() => void salvar()} disabled={ocupado}>
          Salvar
        </button>
        <button
          className="secundario"
          onClick={() => void conferir()}
          disabled={ocupado}
        >
          Conferir na Meta
        </button>
        <button className="secundario" onClick={aoFechar}>
          Fechar
        </button>
      </div>

      {mensagem && <p className="sucesso">{mensagem}</p>}
      {erro && <p className="erro">{erro}</p>}

      <h3>Lado a lado com a plataforma anterior</h3>
      <p className="nota-de-custo">
        Para trocar sem susto: enquanto a plataforma anterior ainda responde
        neste número, tudo o que chega fica guardado aqui e aparece no painel,
        mas o bot, a IA, as automações e os avisos não mandam nada. Só sai o
        que a equipe enviar daqui. Ao desligar, o bot volta a atender na
        próxima mensagem de cada cliente.
      </p>
      {empresa.ladoALadoDesde ? (
        <p>
          Lado a lado desde{' '}
          {new Date(empresa.ladoALadoDesde).toLocaleDateString('pt-BR')}.{' '}
          <button
            className="secundario"
            disabled={ocupado}
            onClick={() => void alternarLadoALado(false)}
          >
            Desligar lado a lado
          </button>
        </p>
      ) : (
        <button
          className="secundario"
          disabled={ocupado}
          onClick={() => void alternarLadoALado(true)}
        >
          Ligar lado a lado
        </button>
      )}

      {itens && (
        <ul aria-label="Resultado da conferência">
          {itens.map((item, indice) => (
            <li key={indice}>
              <strong>{ROTULO_DO_NIVEL[item.nivel]}</strong> {item.texto}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
