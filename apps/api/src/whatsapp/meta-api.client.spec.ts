import { ConfigService } from '@nestjs/config';
import { MetaConfig } from '../config/configuration';
import { CredenciaisMetaService } from './credenciais-meta.service';
import { ErroDaMetaApi, MetaApiClient, VERSAO_GRAPH } from './meta-api.client';

const TELEFONE = '5511987654321';
const CLINICA = 'clinica-1';

/**
 * `meta` aqui e o que a empresa tem cadastrado: o `CredenciaisMetaService`
 * (com os testes dele) e quem decide entre o token dela e o da plataforma.
 */
function cliente(
  meta: Partial<MetaConfig>,
  buscar: jest.Mock,
  ativa = true,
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
  const credenciais = {
    daEmpresa: async (clinicaId: string) => {
      expect(clinicaId).toBe(CLINICA);

      return {
        accessToken: meta.accessToken ?? '',
        phoneNumberId: meta.phoneNumberId || null,
        ativa,
      };
    },
  } as unknown as CredenciaisMetaService;

  return new MetaApiClient(config, buscar as unknown as typeof fetch, credenciais);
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
      CLINICA,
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

    await cliente(CONFIGURADO, buscar).enviarBotoes(CLINICA, TELEFONE, 'Confirma?', [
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
      CLINICA,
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
      CLINICA,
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
      CLINICA,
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
      .enviarTexto(CLINICA, TELEFONE, 'Oi')
      .catch((e: unknown) => e);

    expect(erro).toBeInstanceOf(ErroDaMetaApi);
    expect(erro).toMatchObject({ status: 400, codigo: 131047 });
  });

  it('resposta sem id de mensagem e tratada como falha', async () => {
    const buscar = jest.fn().mockResolvedValue(resposta({ messages: [] }));

    await expect(
      cliente(CONFIGURADO, buscar).enviarTexto(CLINICA, TELEFONE, 'Oi'),
    ).rejects.toBeInstanceOf(ErroDaMetaApi);
  });

  it('sem token configurado o envio e simulado, sem chamada HTTP', async () => {
    const buscar = jest.fn();

    const resultado = await cliente({ accessToken: '' }, buscar).enviarTexto(
      CLINICA,
      TELEFONE,
      'Oi',
    );

    expect(buscar).not.toHaveBeenCalled();
    expect(resultado.simulado).toBe(true);
    expect(resultado.waMessageId).toContain('SIMULADO');
  });

  it('com token mas sem numero da empresa, falha sem sair por outro numero (Lote 8)', async () => {
    const buscar = jest.fn();
    const meta = cliente({ accessToken: 'token-de-teste', phoneNumberId: '' }, buscar);

    await expect(meta.enviarTexto(CLINICA, TELEFONE, 'Oi')).rejects.toMatchObject({
      name: 'ErroDaMetaApi',
      status: 409,
      message: expect.stringContaining('numero do WhatsApp'),
    });
    await expect(
      meta.subirMidia(CLINICA, Buffer.from('x'), 'image/jpeg', 'a.jpg'),
    ).rejects.toMatchObject({ status: 409 });
    expect(buscar).not.toHaveBeenCalled();
  });

  it('empresa desativada nao envia, nem simulado (Lote 8)', async () => {
    const buscar = jest.fn();

    for (const meta of [
      cliente(CONFIGURADO, buscar, false),
      cliente({ accessToken: '' }, buscar, false),
    ]) {
      await expect(meta.enviarTexto(CLINICA, TELEFONE, 'Oi')).rejects.toMatchObject({
        name: 'ErroDaMetaApi',
        status: 409,
        message: expect.stringContaining('desativada'),
      });
    }
    expect(buscar).not.toHaveBeenCalled();
  });

  describe('numero registrado (Lote 3)', () => {
    it('le o display_phone_number e devolve so os digitos', async () => {
      const buscar = jest
        .fn()
        .mockResolvedValue(resposta({ display_phone_number: '+55 11 8765-4321' }));

      await expect(
        cliente(CONFIGURADO, buscar).numeroRegistrado(CLINICA),
      ).resolves.toBe('551187654321');
      expect(buscar.mock.calls[0][0]).toBe(
        `https://graph.facebook.com/${VERSAO_GRAPH}/109876543210987?fields=display_phone_number`,
      );
    });

    it('sem token nem chama a Graph', async () => {
      const buscar = jest.fn();

      await expect(cliente({}, buscar).numeroRegistrado(CLINICA)).resolves.toBeNull();
      expect(buscar).not.toHaveBeenCalled();
    });

    it('erro da Graph sobe como ErroDaMetaApi', async () => {
      const buscar = jest
        .fn()
        .mockResolvedValue(resposta({ error: { code: 100 } }, false, 400));

      await expect(
        cliente(CONFIGURADO, buscar).numeroRegistrado(CLINICA),
      ).rejects.toBeInstanceOf(ErroDaMetaApi);
    });
  });

  describe('midia do atendente (Lote 2)', () => {
    it('sobe o arquivo em multipart para /{numero}/media e devolve o id', async () => {
      const buscar = jest.fn().mockResolvedValue(resposta({ id: 'media-42' }));

      const subida = await cliente(CONFIGURADO, buscar).subirMidia(
        CLINICA,
        Buffer.from([0xff, 0xd8, 0xff]),
        'image/jpeg',
        'raio-x.jpg',
      );

      expect(subida).toEqual({ mediaId: 'media-42', simulada: false });

      const [url, opcoes] = buscar.mock.calls[0];
      expect(url).toBe(
        `https://graph.facebook.com/${VERSAO_GRAPH}/109876543210987/media`,
      );
      expect(opcoes.method).toBe('POST');
      expect(opcoes.headers).toEqual({ Authorization: 'Bearer token-de-teste' });

      const formulario = opcoes.body as FormData;
      expect(formulario.get('messaging_product')).toBe('whatsapp');
      expect(formulario.get('type')).toBe('image/jpeg');
      const arquivo = formulario.get('file') as File;
      expect(arquivo.name).toBe('raio-x.jpg');
      expect(arquivo.size).toBe(3);
    });

    it('upload recusado vira ErroDaMetaApi com o codigo da Meta', async () => {
      const buscar = jest.fn().mockResolvedValue(
        resposta(
          { error: { message: 'Media upload error', code: 131053 } },
          false,
          400,
        ),
      );

      await expect(
        cliente(CONFIGURADO, buscar).subirMidia(
          CLINICA,
          Buffer.from('x'),
          'image/png',
          'a.png',
        ),
      ).rejects.toMatchObject({ status: 400, codigo: 131053 });
    });

    it('sem token, upload simulado e sem chamada HTTP', async () => {
      const buscar = jest.fn();

      const subida = await cliente({}, buscar).subirMidia(
        CLINICA,
        Buffer.from('x'),
        'image/png',
        'a.png',
      );

      expect(buscar).not.toHaveBeenCalled();
      expect(subida.simulada).toBe(true);
    });

    it('imagem vai pelo id com legenda', async () => {
      const buscar = jest
        .fn()
        .mockResolvedValue(resposta({ messages: [{ id: 'wamid.FOTO' }] }));

      await cliente(CONFIGURADO, buscar).enviarMidia(
        CLINICA,
        TELEFONE,
        'image',
        'media-42',
        { legenda: 'Segue', nomeDoArquivo: 'raio-x.jpg' },
      );

      expect(JSON.parse(buscar.mock.calls[0][1].body)).toEqual({
        messaging_product: 'whatsapp',
        to: TELEFONE,
        type: 'image',
        image: { id: 'media-42', caption: 'Segue' },
      });
    });

    it('documento leva o nome do arquivo; audio nao leva legenda', async () => {
      const buscar = jest
        .fn()
        .mockResolvedValue(resposta({ messages: [{ id: 'wamid.X' }] }));
      const meta = cliente(CONFIGURADO, buscar);

      await meta.enviarMidia(CLINICA, TELEFONE, 'document', 'm1', {
        legenda: 'Orcamento',
        nomeDoArquivo: 'orcamento.pdf',
      });
      await meta.enviarMidia(CLINICA, TELEFONE, 'audio', 'm2', { legenda: 'ignorada' });

      expect(JSON.parse(buscar.mock.calls[0][1].body).document).toEqual({
        id: 'm1',
        caption: 'Orcamento',
        filename: 'orcamento.pdf',
      });
      expect(JSON.parse(buscar.mock.calls[1][1].body).audio).toEqual({
        id: 'm2',
      });
    });
  });

  it('corpo que nao e JSON vira erro com o status, e nao SyntaxError', async () => {
    const buscar = jest.fn().mockResolvedValue({
      ok: false,
      status: 502,
      text: async () => '<html>Bad Gateway</html>',
    } as unknown as Response);

    const erro = await cliente(CONFIGURADO, buscar)
      .enviarTexto(CLINICA, TELEFONE, 'Oi')
      .catch((e: unknown) => e);

    expect(erro).toBeInstanceOf(ErroDaMetaApi);
    expect(erro).toMatchObject({ status: 502 });
  });
});
