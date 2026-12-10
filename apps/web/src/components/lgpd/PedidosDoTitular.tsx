import { useEffect, useState, type FormEvent } from 'react';
import * as api from '../../lib/api';
import { ApiError } from '../../lib/api';
import { baixar } from '../../lib/qr';
import type { ClienteDoPedido } from '../../types';

/** `5511987654321` → `+55 (11) 98765-4321`, para a equipe conferir o número. */
export function telefoneLegivel(telefone: string): string {
  const br = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(telefone);

  return br ? `+55 (${br[1]}) ${br[2]}-${br[3]}` : `+${telefone}`;
}

const dataCurta = (iso: string) =>
  new Date(iso).toLocaleDateString('pt-BR', { dateStyle: 'short' });

/**
 * Pedidos do titular (Lote 11): quando alguém pede os próprios dados ou a
 * exclusão deles (LGPD, art. 18), a equipe acha o cadastro pelo telefone ou
 * pelo nome, baixa a cópia em .zip (declaração legível, dados.json e
 * arquivos) ou apaga a pedido. As duas ações pedem o motivo, que vai para a
 * trilha de auditoria. Até aqui a exclusão só existia na API.
 */
export function PedidosDoTitular({ onAlterou }: { onAlterou: () => void }) {
  const [faltando, setFaltando] = useState<string[]>([]);
  const [busca, setBusca] = useState('');
  const [resultados, setResultados] = useState<ClienteDoPedido[] | null>(null);
  const [limitada, setLimitada] = useState(false);
  const [escolhido, setEscolhido] = useState<ClienteDoPedido | null>(null);
  const [motivo, setMotivo] = useState('');
  const [confirmando, setConfirmando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    // O aviso é só uma ajuda: sem ele a tela funciona igual.
    api
      .obterConfiguracaoDaClinica()
      .then((configuracao) => setFaltando(configuracao.controlador.faltando))
      .catch(() => undefined);
  }, []);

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

  const buscar = (evento: FormEvent) => {
    evento.preventDefault();

    return executar(async () => {
      const resposta = await api.buscarTitular(busca.trim());

      setResultados(resposta.clientes);
      setLimitada(resposta.buscaPorNomeLimitada);
      setEscolhido(resposta.clientes.length === 1 ? resposta.clientes[0] : null);
      setConfirmando(false);
      setMotivo('');
    });
  };

  const escolher = (cliente: ClienteDoPedido) => {
    setEscolhido(cliente);
    setConfirmando(false);
    // O motivo e de um pedido: nao pode ir para a auditoria de outra pessoa.
    setMotivo('');
    setMensagem(null);
    setErro(null);
  };

  const baixarDados = (cliente: ClienteDoPedido) =>
    executar(async () => {
      const zip = await api.baixarDadosDoTitular(cliente.id, motivo.trim());
      const hoje = new Date().toLocaleDateString('en-CA');

      baixar(zip, `dados-${hoje}-${cliente.id.slice(0, 8)}.zip`);
      setMensagem(
        'Cópia baixada. Entregue à pessoa por um canal seguro, como o próprio WhatsApp dela; o arquivo tem tudo o que a empresa guarda.',
      );
      onAlterou();
    });

  const apagar = (cliente: ClienteDoPedido) =>
    executar(async () => {
      const resultado = await api.esquecerCliente(cliente.id, motivo.trim());

      setMensagem(
        `Cadastro de ${cliente.nome ?? telefoneLegivel(cliente.telefone)} anonimizado em ${new Date(
          resultado.anonimizadoEm,
        ).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}.`,
      );
      setResultados((atuais) => atuais?.filter((item) => item.id !== cliente.id) ?? null);
      setEscolhido(null);
      setConfirmando(false);
      setMotivo('');
      onAlterou();
    });

  const motivoValido = motivo.trim().length >= 5;

  return (
    <section className="card">
      <h2>Pedidos do titular</h2>
      <p className="subtitle">
        Quando um cliente pede os próprios dados ou a exclusão deles (LGPD, art.
        18). A cópia sai em .zip, com uma declaração para a pessoa ler, os dados
        completos e as fotos, áudios e documentos. A lei dá 15 dias para a
        declaração completa.
      </p>

      {faltando.length > 0 && (
        <p className="aviso" role="note">
          A declaração vai sair sem: {faltando.join(', ')}. Preencha em
          Configuração da empresa, na parte “Quem responde pelos dados”.
        </p>
      )}

      <form className="busca-titular" onSubmit={(evento) => void buscar(evento)}>
        <label htmlFor="busca-titular">Telefone com DDD ou nome</label>
        <input
          id="busca-titular"
          value={busca}
          onChange={(evento) => setBusca(evento.target.value)}
          placeholder="(11) 98765-4321 ou Maria"
        />
        <button type="submit" disabled={ocupado || busca.trim().length < 3}>
          Buscar
        </button>
      </form>

      {resultados?.length === 0 && (
        <p className="vazio">
          Ninguém encontrado. Confira o número com DDD; cadastro já apagado não
          aparece.
        </p>
      )}

      {limitada && (
        <p className="subtitle">
          A busca por nome olhou só os cadastros mais recentes. Para alguém
          antigo, busque pelo telefone.
        </p>
      )}

      {resultados && resultados.length > 0 && (
        <ul className="lista-de-titulares">
          {resultados.map((cliente) => (
            <li key={cliente.id}>
              <label className="checkbox">
                <input
                  type="radio"
                  name="titular"
                  checked={escolhido?.id === cliente.id}
                  onChange={() => escolher(cliente)}
                />
                <span>
                  <strong>{cliente.nome ?? '(sem nome)'}</strong> ·{' '}
                  {telefoneLegivel(cliente.telefone)} · {cliente.etapa} ·
                  cadastrado em {dataCurta(cliente.cadastradoEm)}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}

      {escolhido && (
        <div className="pedido-do-titular">
          <h3>
            {escolhido.nome ?? '(sem nome)'} · {telefoneLegivel(escolhido.telefone)}
          </h3>
          <p className="subtitle">
            Confira que o pedido veio desta pessoa, por exemplo pelo próprio
            número dela no WhatsApp.
          </p>

          <label htmlFor="motivo-pedido">Como chegou o pedido</label>
          <input
            id="motivo-pedido"
            value={motivo}
            onChange={(evento) => setMotivo(evento.target.value)}
            placeholder="Pedido pelo WhatsApp em 10/12, do próprio número"
          />

          {confirmando ? (
            <div className="concessao confirmacao-perigosa" role="alert">
              <p>
                Isto apaga de vez o nome, o telefone, as mensagens, as fotos, os
                áudios e os documentos de{' '}
                <strong>{escolhido.nome ?? telefoneLegivel(escolhido.telefone)}</strong>
                . Não dá para desfazer. Se a pessoa também pediu a cópia, baixe
                antes.
              </p>
              <button
                className="perigo"
                disabled={ocupado || !motivoValido}
                onClick={() => void apagar(escolhido)}
              >
                Apagar de vez
              </button>{' '}
              <button className="secundario" onClick={() => setConfirmando(false)}>
                Cancelar
              </button>
            </div>
          ) : (
            <p>
              <button
                disabled={ocupado || !motivoValido}
                onClick={() => void baixarDados(escolhido)}
              >
                Baixar os dados
              </button>{' '}
              <button
                className="perigo"
                disabled={ocupado || !motivoValido}
                onClick={() => setConfirmando(true)}
              >
                Apagar a pedido do titular
              </button>
            </p>
          )}
        </div>
      )}

      {mensagem && <p className="sucesso">{mensagem}</p>}
      {erro && <p className="erro">{erro}</p>}
    </section>
  );
}
