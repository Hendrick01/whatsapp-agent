import { CanalCampanha, TipoMensagem } from '@prisma/client';
import { EventoMensagemRecebida } from '../whatsapp/payload';
import { resolverOrigem, ROTULO_ORGANICO } from './origem';

function evento(
  parcial: Partial<EventoMensagemRecebida> = {},
): EventoMensagemRecebida {
  return {
    tipo: 'MENSAGEM_RECEBIDA',
    chaveDedup: 'msg:wamid.X',
    waMessageId: 'wamid.X',
    telefone: '5511987654321',
    tipoMensagem: TipoMensagem.TEXTO,
    enviadaEm: new Date('2026-08-17T12:00:00.000Z'),
    payload: {},
    ...parcial,
  };
}

describe('resolverOrigem: referral (fonte principal da ETP10)', () => {
  it('usa o anuncio do referral e monta a campanha pelo titulo', () => {
    const origem = resolverOrigem(
      evento({
        referral: {
          source_type: 'ad',
          source_id: '120210000000000',
          source_url: 'https://fb.me/abc',
          headline: 'Implante com 20% off',
        },
        texto: 'Quero saber do implante',
      }),
    );

    expect(origem).toEqual({
      rotulo: 'Facebook',
      fonte: 'REFERRAL',
      canal: CanalCampanha.FACEBOOK,
      campanha: {
        nome: 'Implante com 20% off',
        anuncioId: '120210000000000',
      },
    });
  });

  it('reconhece Instagram pela url do anuncio', () => {
    const origem = resolverOrigem(
      evento({
        referral: {
          source_id: '999',
          source_url: 'https://www.instagram.com/p/xyz',
          headline: 'Clareamento',
        },
      }),
    );

    expect(origem.canal).toBe(CanalCampanha.INSTAGRAM);
    expect(origem.rotulo).toBe('Instagram');
  });

  it('sem url identificavel assume Facebook (Click-to-WhatsApp)', () => {
    const origem = resolverOrigem(
      evento({ referral: { source_id: '999', source_type: 'ad' } }),
    );

    expect(origem.canal).toBe(CanalCampanha.FACEBOOK);
  });

  it('sem titulo nomeia a campanha pelo id do anuncio', () => {
    const origem = resolverOrigem(
      evento({ referral: { source_id: '120210000000000' } }),
    );

    expect(origem.campanha?.nome).toBe('Anuncio 120210000000000');
  });

  it('referral tem prioridade sobre o texto do link', () => {
    // O texto pode ser editado pelo usuario; o referral vem da Meta.
    const origem = resolverOrigem(
      evento({
        referral: { source_id: '1', source_url: 'instagram.com', headline: 'X' },
        texto: 'FACEBOOK',
      }),
    );

    expect(origem.fonte).toBe('REFERRAL');
    expect(origem.canal).toBe(CanalCampanha.INSTAGRAM);
  });

  it('referral sem source_id nao serve: cai para as fontes seguintes', () => {
    const origem = resolverOrigem(
      evento({ referral: { source_type: 'ad' }, texto: 'FACEBOOK' }),
    );

    expect(origem.fonte).toBe('TEXTO_LINK');
  });
});

describe('resolverOrigem: UTM', () => {
  it('extrai source, medium e campaign do texto', () => {
    const origem = resolverOrigem(
      evento({
        texto:
          'Ola! utm_source=facebook&utm_medium=cpc&utm_campaign=implante_agosto',
      }),
    );

    expect(origem).toEqual({
      rotulo: 'Facebook',
      fonte: 'UTM',
      canal: CanalCampanha.FACEBOOK,
      campanha: {
        nome: 'implante_agosto',
        utmSource: 'facebook',
        utmMedium: 'cpc',
        utmCampaign: 'implante_agosto',
      },
    });
  });

  it('nomeia a campanha pelo source quando nao ha utm_campaign', () => {
    const origem = resolverOrigem(evento({ texto: 'utm_source=google' }));

    expect(origem.canal).toBe(CanalCampanha.GOOGLE);
    expect(origem.campanha?.nome).toBe('google');
  });

  it('utm_source desconhecido nao inventa canal', () => {
    const origem = resolverOrigem(
      evento({ texto: 'utm_source=jornal&utm_campaign=bairro' }),
    );

    expect(origem.canal).toBe(CanalCampanha.ORGANICO);
    expect(origem.campanha?.nome).toBe('bairro');
  });

  it('decodifica valor com escape de url', () => {
    const origem = resolverOrigem(
      evento({ texto: 'utm_source=facebook&utm_campaign=implante%20agosto' }),
    );

    expect(origem.campanha?.utmCampaign).toBe('implante agosto');
  });
});

describe('resolverOrigem: texto do link wa.me', () => {
  it('reconhece a palavra-chave do link e nao cria campanha', () => {
    const origem = resolverOrigem(evento({ texto: 'FACEBOOK' }));

    expect(origem).toEqual({
      rotulo: 'Facebook',
      fonte: 'TEXTO_LINK',
      canal: CanalCampanha.FACEBOOK,
    });
    // O texto diz o canal, nao a campanha — inventar uma sujaria o ROI da ETP12.
    expect(origem.campanha).toBeUndefined();
  });

  it('reconhece Instagram e Google', () => {
    expect(resolverOrigem(evento({ texto: 'vim do Instagram' })).canal).toBe(
      CanalCampanha.INSTAGRAM,
    );
    expect(resolverOrigem(evento({ texto: 'achei no google' })).canal).toBe(
      CanalCampanha.GOOGLE,
    );
  });
});

describe('resolverOrigem: default organico (travado na ETP10)', () => {
  it('mensagem comum sem parametro nenhum e Organico', () => {
    const origem = resolverOrigem(evento({ texto: 'Bom dia, queria um horario' }));

    expect(origem).toEqual({
      rotulo: ROTULO_ORGANICO,
      fonte: 'ORGANICO',
      canal: CanalCampanha.ORGANICO,
    });
  });

  it('mensagem sem texto (audio, imagem sem legenda) tambem e Organico', () => {
    const origem = resolverOrigem(
      evento({ tipoMensagem: TipoMensagem.AUDIO, texto: undefined }),
    );

    expect(origem.fonte).toBe('ORGANICO');
  });

  it('usa o rotulo com acento, como definido na ETP10', () => {
    expect(resolverOrigem(evento()).rotulo).toBe('Orgânico');
  });
});
