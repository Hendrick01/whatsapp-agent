import { ConfigService } from '@nestjs/config';
import { ERROS_DA_META, GraphFalsa, JPEG_FALSO } from '../../test/graph-falsa';
import { MetaConfig } from '../config/configuration';
import { CredenciaisMetaService } from './credenciais-meta.service';
import { ErroDaMetaApi, MetaApiClient, VERSAO_GRAPH } from './meta-api.client';

/**
 * O cliente da Meta contra uma Graph de mentira, com HTTP de verdade (Lote 2,
 * item 16 do comparativo com o guia). Os testes de `meta-api.client.spec.ts`
 * trocam o `fetch` por um mock; aqui so o endereco muda.
 */

const TELEFONE = '5511987654321';
const NUMERO = '109876543210987';
const CLINICA = 'clinica-1';

describe('MetaApiClient contra a Graph falsa', () => {
  const graph = new GraphFalsa();

  const cliente = (meta: Partial<MetaConfig> = {}): MetaApiClient =>
    new MetaApiClient(
      {
        getOrThrow: () => ({
          appSecret: '',
          verifyToken: '',
          accessToken: 'token-de-teste',
          phoneNumberId: NUMERO,
          wabaId: '',
          tempoLimiteMs: 2000,
          ...meta,
        }),
      } as unknown as ConfigService,
      graph.fetch,
      {
        daEmpresa: async () => ({
          accessToken: 'token-de-teste',
          phoneNumberId: NUMERO,
          ativa: true,
        }),
      } as unknown as CredenciaisMetaService,
    );

  beforeAll(() => graph.iniciar());
  afterAll(() => graph.parar());
  beforeEach(() => graph.limpar());

  it('texto sai em JSON, com o token, para o endpoint do numero', async () => {
    const resultado = await cliente().enviarTexto(CLINICA, TELEFONE, 'Bom dia!');

    expect(resultado.waMessageId).toMatch(/^wamid\.FALSO-/);

    const [pedido] = graph.pedidos;
    expect(pedido.metodo).toBe('POST');
    expect(pedido.caminho).toBe(`/${VERSAO_GRAPH}/${NUMERO}/messages`);
    expect(pedido.cabecalhos.authorization).toBe('Bearer token-de-teste');
    expect(pedido.cabecalhos['content-type']).toBe('application/json');
    expect(JSON.parse(pedido.corpo.toString())).toMatchObject({
      messaging_product: 'whatsapp',
      to: TELEFONE,
      text: { body: 'Bom dia!' },
    });
  });

  it.each([
    ['fora da janela de 24h', ERROS_DA_META.foraDaJanela, 400, 131047],
    ['fora da lista de teste', ERROS_DA_META.foraDaListaDeTeste, 400, 131030],
    ['pais restrito', ERROS_DA_META.paisRestrito, 400, 130497],
    ['token expirado', ERROS_DA_META.tokenExpirado, 401, 190],
  ])(
    'erro %s vira ErroDaMetaApi com status e codigo',
    async (_, erro, status, codigo) => {
      graph.responder(erro);

      const falha = await cliente()
        .enviarTexto(CLINICA, TELEFONE, 'Oi')
        .catch((e: unknown) => e);

      expect(falha).toBeInstanceOf(ErroDaMetaApi);
      expect(falha).toMatchObject({ status, codigo });
    },
  );

  it('pagina de erro do proxy (HTML) vira erro com o status, e nao SyntaxError', async () => {
    graph.responder({
      status: 502,
      corpoCru: '<html><h1>502 Bad Gateway</h1></html>',
    });

    await expect(cliente().enviarTexto(CLINICA, TELEFONE, 'Oi')).rejects.toMatchObject({
      name: 'ErroDaMetaApi',
      status: 502,
    });
  });

  it('JSON cortado no meio com status 200 vira falha, e nao SyntaxError', async () => {
    graph.responder({ status: 200, corpoCru: '{"messages":[{"id":"wamid.' });

    await expect(cliente().enviarTexto(CLINICA, TELEFONE, 'Oi')).rejects.toMatchObject({
      name: 'ErroDaMetaApi',
      status: 502,
    });
  });

  it('Graph que nao responde: desiste no teto, e nao segura o worker', async () => {
    graph.responder({
      status: 200,
      corpo: { messages: [{ id: 'tarde' }] },
      atrasoMs: 5000,
    });
    const inicio = Date.now();

    await expect(
      cliente({ tempoLimiteMs: 300 }).enviarTexto(CLINICA, TELEFONE, 'Oi'),
    ).rejects.toMatchObject({ name: 'ErroDaMetaApi', status: 504 });
    expect(Date.now() - inicio).toBeLessThan(3000);
  });

  it('upload de midia chega em multipart com os bytes intactos', async () => {
    const subida = await cliente().subirMidia(
      CLINICA,
      JPEG_FALSO,
      'image/jpeg',
      'raio-x.jpg',
    );

    expect(subida.mediaId).toMatch(/^midia-falsa-/);

    const [pedido] = graph.pedidos;
    expect(pedido.caminho).toBe(`/${VERSAO_GRAPH}/${NUMERO}/media`);
    expect(pedido.cabecalhos['content-type']).toMatch(
      /^multipart\/form-data; boundary=/,
    );

    const corpo = pedido.corpo.toString('latin1');
    expect(corpo).toContain('name="messaging_product"');
    expect(corpo).toContain('filename="raio-x.jpg"');
    expect(pedido.corpo.includes(JPEG_FALSO)).toBe(true);
  });

  it('subir e mandar: a mensagem aponta o id que a Graph devolveu', async () => {
    const meta = cliente();
    const { mediaId } = await meta.subirMidia(
      CLINICA,
      JPEG_FALSO,
      'image/jpeg',
      'a.jpg',
    );

    await meta.enviarMidia(CLINICA, TELEFONE, 'image', mediaId, { legenda: '*Ana:*' });

    expect(JSON.parse(graph.pedidos[1].corpo.toString())).toMatchObject({
      type: 'image',
      image: { id: mediaId, caption: '*Ana:*' },
    });
  });

  it('download da midia do paciente: consulta, depois o arquivo, ambos com token', async () => {
    const midia = await cliente().baixarMidia(CLINICA, 'midia-do-paciente');

    expect(midia).toEqual({
      conteudo: JPEG_FALSO,
      mime: 'image/jpeg',
      simulada: false,
    });
    expect(graph.pedidos.map((pedido) => pedido.caminho)).toEqual([
      `/${VERSAO_GRAPH}/midia-do-paciente`,
      '/arquivos/midia-do-paciente',
    ]);
    expect(
      graph.pedidos.every(
        (pedido) => pedido.cabecalhos.authorization === 'Bearer token-de-teste',
      ),
    ).toBe(true);
  });

  it('token expirado na consulta da midia traz o codigo 190', async () => {
    graph.responder(ERROS_DA_META.tokenExpirado);

    await expect(cliente().baixarMidia(CLINICA, 'm1')).rejects.toMatchObject({
      status: 401,
      codigo: 190,
    });
  });

  it('aguenta rajada: 50 envios simultaneos, cada um com seu id', async () => {
    const meta = cliente();

    const resultados = await Promise.all(
      Array.from({ length: 50 }, (_, indice) =>
        meta.enviarTexto(CLINICA, TELEFONE, `mensagem ${indice}`),
      ),
    );

    expect(new Set(resultados.map((r) => r.waMessageId)).size).toBe(50);
    expect(graph.pedidos).toHaveLength(50);
  });
});
