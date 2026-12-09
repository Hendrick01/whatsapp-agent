import { useEffect, useState } from 'react';
import * as api from '../../lib/api';
import { ApiError } from '../../lib/api';
import {
  baixar,
  ehLinkDeCanal,
  linkDoNumero,
  mensagemDaUnidade,
  pngDoSvg,
  svgComLogo,
  urlDoSvg,
} from '../../lib/qr';
import type { Unidade } from '../../types';

type Destino = 'numero' | 'canal';

const MENSAGEM_PADRAO = 'Olá! Vi o QR da clínica e quero atendimento.';
const MENSAGEM_MAXIMA = 200;
const LOGO_MAXIMA_KB = 1024;
const TAMANHO_DO_PNG = 2048;

/**
 * QR com a logo (Lote 3, item 25 do comparativo). Do número da clínica, com
 * uma mensagem que já vem escrita, ou do canal do WhatsApp, que é onde a
 * oferta sai de graça.
 */
export function QrCard() {
  const [destino, setDestino] = useState<Destino>('numero');
  const [numero, setNumero] = useState('');
  const [doRegistro, setDoRegistro] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState(MENSAGEM_PADRAO);
  const [canal, setCanal] = useState('');
  const [unidades, setUnidades] = useState<Unidade[]>([]);
  const [unidadeId, setUnidadeId] = useState('');
  const [logo, setLogo] = useState<string | null>(null);
  const [qr, setQr] = useState<{ url: string; svg: string } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    // Com duas ou mais unidades ativas, cada uma ganha link proprio (Lote 5).
    api
      .listarUnidades()
      .then((lista) => setUnidades(lista.filter((unidade) => unidade.ativa)))
      .catch(() => setUnidades([]));

    api
      .obterDivulgacao()
      .then((dados) => {
        setNumero(dados.numero ?? '');
        setDoRegistro(dados.numero !== null);
        setAviso(dados.aviso);
      })
      .catch(() =>
        setAviso(
          'Não foi possível ler o número: informe como está registrado.',
        ),
      );
  }, []);

  const unidade =
    unidades.length >= 2
      ? (unidades.find((item) => item.id === unidadeId) ?? null)
      : null;
  const marca = unidade ? ` #${unidade.codigo}` : '';
  const url =
    destino === 'numero'
      ? linkDoNumero(
          numero,
          mensagemDaUnidade(mensagem, unidade?.codigo ?? null),
        )
      : canal.trim();
  const arquivo = unidade ? `qr-whatsapp-${unidade.codigo}` : 'qr-whatsapp';
  const digitos = numero.replace(/\D/g, '');
  const pronto =
    destino === 'numero'
      ? digitos.length >= 10 && digitos.length <= 15
      : ehLinkDeCanal(canal);

  const mudar = (acao: () => void) => {
    acao();
    setQr(null);
    setErro(null);
  };

  const escolherLogo = (arquivo: File | undefined) => {
    if (!arquivo) return;

    if (!/^image\/(png|jpeg|svg\+xml|webp)$/.test(arquivo.type)) {
      setErro('Use uma imagem PNG, JPEG, SVG ou WebP');
      return;
    }

    if (arquivo.size > LOGO_MAXIMA_KB * 1024) {
      setErro(`Logo acima de ${LOGO_MAXIMA_KB} KB`);
      return;
    }

    const leitor = new FileReader();
    leitor.onload = () => {
      setLogo(typeof leitor.result === 'string' ? leitor.result : null);
      setErro(null);
    };
    leitor.readAsDataURL(arquivo);
  };

  const gerar = async () => {
    setErro(null);
    setOcupado(true);

    try {
      setQr(await api.gerarQr(url));
    } catch (causa) {
      setErro(causa instanceof ApiError ? causa.message : 'Falha ao gerar');
    } finally {
      setOcupado(false);
    }
  };

  const final = qr ? svgComLogo(qr.svg, logo) : null;

  const baixarPng = async () => {
    if (!final) return;

    try {
      baixar(await pngDoSvg(final, TAMANHO_DO_PNG), `${arquivo}.png`);
    } catch (causa) {
      setErro(causa instanceof Error ? causa.message : 'Falha no PNG');
    }
  };

  return (
    <section className="card qr">
      <h2>QR para divulgação</h2>
      <p className="subtitle">
        Para a recepção, o cartão e o material impresso. A logo fica no centro e
        não sai deste navegador.
      </p>

      <fieldset className="assistente-modos">
        <legend>Leva para</legend>
        <label className="checkbox">
          <input
            type="radio"
            name="destino-do-qr"
            checked={destino === 'numero'}
            onChange={() => mudar(() => setDestino('numero'))}
          />
          O número da clínica, com uma mensagem pronta
        </label>
        <label className="checkbox">
          <input
            type="radio"
            name="destino-do-qr"
            checked={destino === 'canal'}
            onChange={() => mudar(() => setDestino('canal'))}
          />
          O canal do WhatsApp da clínica
        </label>
      </fieldset>

      {destino === 'numero' ? (
        <>
          <label htmlFor="qr-numero">Número</label>
          <input
            id="qr-numero"
            inputMode="numeric"
            value={numero}
            readOnly={doRegistro}
            onChange={(e) => mudar(() => setNumero(e.target.value))}
          />
          <p className="muted">
            {doRegistro
              ? 'Como está registrado na Meta: é o formato que funciona no link.'
              : (aviso ??
                'Use o formato registrado na Meta, com DDI e DDD.')}{' '}
            Com ou sem o nono dígito, siga o registro: o formato errado abre a
            conversa com outro número.
          </p>

          {unidades.length >= 2 && (
            <>
              <label htmlFor="qr-unidade">Unidade</label>
              <select
                id="qr-unidade"
                value={unidadeId}
                onChange={(e) => mudar(() => setUnidadeId(e.target.value))}
              >
                <option value="">Nenhuma: o bot pergunta a unidade</option>
                {unidades.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.nome}
                  </option>
                ))}
              </select>
              {unidade && (
                <p className="muted">
                  A mensagem leva {marca.trim()} no fim: o bot reconhece e põe a
                  conversa na {unidade.nome}, sem perguntar.
                </p>
              )}
            </>
          )}

          <label htmlFor="qr-mensagem">Mensagem que já vem escrita</label>
          <input
            id="qr-mensagem"
            maxLength={MENSAGEM_MAXIMA - marca.length}
            value={mensagem}
            onChange={(e) => mudar(() => setMensagem(e.target.value))}
          />
        </>
      ) : (
        <>
          <label htmlFor="qr-canal">Link do canal</label>
          <input
            id="qr-canal"
            placeholder="https://whatsapp.com/channel/..."
            value={canal}
            onChange={(e) => mudar(() => setCanal(e.target.value))}
          />
          <p className="muted">
            O canal se cria no app do WhatsApp Business, em Atualizações →
            Canais, e o link fica em Compartilhar. Seguir o canal é grátis;
            mandar a mesma oferta por modelo de marketing custa cerca de R$ 0,32
            por pessoa.
          </p>
        </>
      )}

      <label htmlFor="qr-logo">Logo (opcional)</label>
      <input
        id="qr-logo"
        type="file"
        accept="image/png,image/jpeg,image/svg+xml,image/webp"
        onChange={(e) => escolherLogo(e.target.files?.[0])}
      />
      {logo && (
        <button
          type="button"
          className="secundario pequeno"
          onClick={() => setLogo(null)}
        >
          Tirar a logo
        </button>
      )}

      {erro && <p className="erro">{erro}</p>}

      <div className="roteiro-acoes">
        <button
          type="button"
          disabled={!pronto || ocupado}
          onClick={() => void gerar()}
        >
          {ocupado ? 'Gerando…' : 'Gerar QR'}
        </button>
      </div>

      {qr && final && (
        <div className="qr-resultado">
          <img
            src={urlDoSvg(final)}
            alt={`QR para ${qr.url}`}
            width={240}
            height={240}
          />
          <p className="muted qr-link">{qr.url}</p>
          <p className="aviso">
            Antes de imprimir, aponte a câmera de um celular para o QR e mande a
            mensagem: é o teste que pega número no formato errado.
          </p>
          <div className="roteiro-acoes">
            <button type="button" onClick={() => void baixarPng()}>
              Baixar PNG
            </button>
            <button
              type="button"
              className="secundario"
              onClick={() =>
                baixar(
                  new Blob([final], { type: 'image/svg+xml' }),
                  `${arquivo}.svg`,
                )
              }
            >
              Baixar SVG
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
