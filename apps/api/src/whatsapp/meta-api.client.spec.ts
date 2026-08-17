import { ConfigService } from '@nestjs/config';
import { MetaConfig } from '../config/configuration';
import { ErroDaMetaApi, MetaApiClient, VERSAO_GRAPH } from './meta-api.client';

const TELEFONE = '5511987654321';

function cliente(
  meta: Partial<MetaConfig>,
  buscar: jest.Mock,
): MetaApiClient {
  const config = {
    getOrThrow: () => ({
      appSecret: '',
      verifyToken: '',
      accessToken: '',
      phoneNumberId: '',
      wabaId: '',
      ...meta,
    }),
  } as unknown as ConfigService;

  return new MetaApiClient(config, buscar as unknown as typeof fetch);
}

function resposta(corpo: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    text: async () => JSON.stringify(corpo),
  } as unknown as Response;
}

const CONFIGURADO = {
  accessToken: 'token-de-teste',
  phoneNumberId: '109876543210987',
};

describe('MetaApiClient', () => {
  it('envia texto para o endpoint do numero, com o token no header', async () => {
    const buscar = jest
      .fn()
      .mockResolvedValue(resposta({ messages: [{ id: 'wamid.SAIU' }] }));

    const resultado = await cliente(CONFIGURADO, buscar).enviarTexto(
      TELEFONE,
      'Bom dia!',
    );

    expect(resultado).toEqual({ waMessageId: 'wamid.SAIU', simulado: false });

    const [url, opcoes] = buscar.mock.calls[0];
    expect(url).toBe(
      `https://graph.facebook.com/${VERSAO_GRAPH}/109876543210987/messages`,
    );
    expect(opcoes.headers.Authorization).toBe('Bearer token-de-teste');
    expect(JSON.parse(opcoes.body)).toEqual({
      messaging_product: 'whatsapp',
      to: TELEFONE,
      type: 'text',
      text: { body: 'Bom dia!', preview_url: false },
    });
  });

  it('monta botoes de resposta respeitando o limite de 3 da Cloud API', async () => {
    const buscar = jest
      .fn()
      .mockResolvedValue(resposta({ messages: [{ id: 'wamid.B' }] }));

    await cliente(CONFIGURADO, buscar).enviarBotoes(TELEFONE, 'Confirma?', [
      { id: 'sim', titulo: 'Sim' },
      { id: 'nao', titulo: 'Não' },
      { id: 'talvez', titulo: 'Talvez' },
      { id: 'extra', titulo: 'Excedente' },
    ]);

    const corpo = JSON.parse(buscar.mock.calls[0][1].body);
    expect(corpo.interactive.action.buttons).toHaveLength(3);
    expect(corpo.interactive.action.buttons[0]).toEqual({
      type: 'reply',
      reply: { id: 'sim', title: 'Sim' },
    });
  });

  it('monta lista respeitando o limite de 10 itens e cortando titulos longos', async () => {
    const buscar = jest
      .fn()
      .mockResolvedValue(resposta({ messages: [{ id: 'wamid.L' }] }));

    await cliente(CONFIGURADO, buscar).enviarLista(
      TELEFONE,
      'Escolha',
      'Ver serviços',
      Array.from({ length: 12 }, (_, indice) => ({
        id: `item-${indice}`,
        titulo: 'titulo bem longo que passa do limite da api',
      })),
    );

    const corpo = JSON.parse(buscar.mock.calls[0][1].body);
    expect(corpo.interactive.action.sections[0].rows).toHaveLength(10);
    expect(
      corpo.interactive.action.sections[0].rows[0].title.length,
    ).toBeLessThanOrEqual(24);
  });

  it('monta template com parametros no corpo', async () => {
    const buscar = jest
      .fn()
      .mockResolvedValue(resposta({ messages: [{ id: 'wamid.T' }] }));

    await cliente(CONFIGURADO, buscar).enviarTemplate(
      TELEFONE,
      'lembrete_consulta',
      'pt_BR',
      ['Maria', 'amanhã às 14h'],
    );

    const corpo = JSON.parse(buscar.mock.calls[0][1].body);
    expect(corpo.template).toMatchObject({
      name: 'lembrete_consulta',
      language: { code: 'pt_BR' },
    });
    expect(corpo.template.components[0].parameters).toEqual([
      { type: 'text', text: 'Maria' },
      { type: 'text', text: 'amanhã às 14h' },
    ]);
  });

  it('template sem parametros nao manda components vazio', async () => {
    const buscar = jest
      .fn()
      .mockResolvedValue(resposta({ messages: [{ id: 'wamid.T' }] }));

    await cliente(CONFIGURADO, buscar).enviarTemplate(
      TELEFONE,
      'aviso',
      'pt_BR',
      [],
    );

    const corpo = JSON.parse(buscar.mock.calls[0][1].body);
    expect(corpo.template.components).toBeUndefined();
  });

  it('traduz erro da Meta em ErroDaMetaApi com status e codigo', async () => {
    const buscar = jest.fn().mockResolvedValue(
      resposta(
        {
          error: {
            message: 'Re-engagement message',
            code: 131047,
          },
        },
        false,
        400,
      ),
    );

    const erro = await cliente(CONFIGURADO, buscar)
      .enviarTexto(TELEFONE, 'Oi')
      .catch((e: unknown) => e);

    expect(erro).toBeInstanceOf(ErroDaMetaApi);
    expect(erro).toMatchObject({ status: 400, codigo: 131047 });
  });

  it('resposta sem id de mensagem e tratada como falha', async () => {
    const buscar = jest.fn().mockResolvedValue(resposta({ messages: [] }));

    await expect(
      cliente(CONFIGURADO, buscar).enviarTexto(TELEFONE, 'Oi'),
    ).rejects.toBeInstanceOf(ErroDaMetaApi);
  });

  it('sem token configurado o envio e simulado, sem chamada HTTP', async () => {
    const buscar = jest.fn();

    const resultado = await cliente({ accessToken: '' }, buscar).enviarTexto(
      TELEFONE,
      'Oi',
    );

    expect(buscar).not.toHaveBeenCalled();
    expect(resultado.simulado).toBe(true);
    expect(resultado.waMessageId).toContain('SIMULADO');
  });
});
