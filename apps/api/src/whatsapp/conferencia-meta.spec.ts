import { StatusAprovacaoMeta } from '@prisma/client';
import {
  compararTemplates,
  conferirMeta,
  EntradaDaConferencia,
  explicarErroDaGraph,
} from './conferencia-meta';

const TOKEN = 'EAAG-token-de-teste-que-nunca-pode-aparecer';
const RAIZ = 'https://graph.teste/v21.0';

type Rotas = Record<string, { status?: number; corpo: unknown }>;

/** `fetch` falso: responde pelo caminho, sem a query. */
function graphFalsa(rotas: Rotas) {
  const chamadas: Array<{ url: string; init?: RequestInit }> = [];

  const buscar = jest.fn((url: string, init?: RequestInit) => {
    chamadas.push({ url, init });
    const caminho = new URL(url).pathname.replace('/v21.0/', '');
    const rota = rotas[caminho];

    if (!rota) {
      return Promise.resolve(
        new Response(JSON.stringify({ error: { code: 100 } }), { status: 400 }),
      );
    }

    return Promise.resolve(
      new Response(JSON.stringify(rota.corpo), { status: rota.status ?? 200 }),
    );
  });

  return { buscar: buscar as unknown as typeof fetch, chamadas };
}

const SAUDAVEL: Rotas = {
  '111': {
    corpo: {
      display_phone_number: '+55 11 99999-0000',
      verified_name: 'Clinica Modelo',
      quality_rating: 'GREEN',
      name_status: 'APPROVED',
    },
  },
  '222': { corpo: { name: 'Clinica Modelo', currency: 'BRL' } },
  '222/phone_numbers': { corpo: { data: [{ id: '111' }] } },
  '222/subscribed_apps': {
    corpo: { data: [{ whatsapp_business_api_data: { name: 'Painel' } }] },
  },
  '222/message_templates': {
    corpo: {
      data: [
        { name: 'lembrete_consulta', language: 'pt_BR', status: 'APPROVED' },
      ],
    },
  },
};

function entrada(
  buscar: typeof fetch,
  extra: Partial<EntradaDaConferencia> = {},
): EntradaDaConferencia {
  return {
    token: TOKEN,
    phoneNumberId: '111',
    wabaId: '222',
    graphUrl: RAIZ,
    templatesLocais: [
      {
        nome: 'lembrete_consulta',
        idioma: 'pt_BR',
        status: StatusAprovacaoMeta.APROVADO,
      },
    ],
    buscar,
    ...extra,
  };
}

const niveis = (itens: Array<{ nivel: string }>) =>
  itens.map((item) => item.nivel);

describe('conferirMeta (Lote 1)', () => {
  it('configuracao saudavel: so ok e o lembrete dos campos assinados', async () => {
    const { buscar } = graphFalsa(SAUDAVEL);

    const itens = await conferirMeta(entrada(buscar));

    expect(niveis(itens).filter((n) => n === 'erro' || n === 'aviso')).toEqual(
      [],
    );
    expect(itens.map((i) => i.texto).join('\n')).toContain(
      'template_category_update',
    );
  });

  it('so le, e o token vai no cabecalho, nunca na URL', async () => {
    const { buscar, chamadas } = graphFalsa(SAUDAVEL);

    await conferirMeta(entrada(buscar));

    expect(chamadas.length).toBeGreaterThan(0);
    for (const chamada of chamadas) {
      expect(chamada.init?.method).toBe('GET');
      expect(chamada.url).not.toContain(TOKEN);
      expect(chamada.init?.headers).toEqual({
        Authorization: `Bearer ${TOKEN}`,
      });
    }
  });

  it('token vencido vira explicacao, sem vazar o token', async () => {
    const { buscar } = graphFalsa(
      Object.fromEntries(
        Object.keys(SAUDAVEL).map((caminho) => [
          caminho,
          {
            status: 401,
            corpo: {
              error: {
                code: 190,
                message: `Error validating access token ${TOKEN}`,
                fbtrace_id: 'Abc123',
              },
            },
          },
        ]),
      ),
    );

    const itens = await conferirMeta(entrada(buscar));
    const texto = itens.map((i) => i.texto).join('\n');

    // Para na primeira: as outras etapas falhariam pelo mesmo motivo.
    expect(niveis(itens)).toEqual(['erro']);
    expect(texto).toContain('System User');
    expect(texto).toContain('Abc123');
    expect(texto).not.toContain(TOKEN);
  });

  it('cada etapa falha sozinha: id errado nao esconde o resto', async () => {
    const { '111': _numero, ...semNumero } = SAUDAVEL;
    const { buscar } = graphFalsa(semNumero);

    const itens = await conferirMeta(entrada(buscar));

    expect(itens[0]).toMatchObject({ nivel: 'erro' });
    expect(itens[0].texto).toMatch(/^numero: .*META_PHONE_NUMBER_ID/);
    expect(itens.some((i) => i.texto.startsWith('WABA "'))).toBe(true);
  });

  it('avisa moeda diferente de real, numero de outra WABA e app nao inscrito', async () => {
    const { buscar } = graphFalsa({
      ...SAUDAVEL,
      '222': { corpo: { name: 'X', currency: 'USD' } },
      '222/phone_numbers': { corpo: { data: [{ id: '999' }] } },
      '222/subscribed_apps': { corpo: { data: [] } },
    });

    const texto = (await conferirMeta(entrada(buscar)))
      .map((i) => `${i.nivel}: ${i.texto}`)
      .join('\n');

    expect(texto).toMatch(/aviso: a WABA e cobrada em USD/);
    expect(texto).toMatch(/erro: o numero nao pertence a essa WABA/);
    expect(texto).toMatch(/erro: nenhum app inscrito/);
  });

  it('avisa qualidade baixa do numero', async () => {
    const { buscar } = graphFalsa({
      ...SAUDAVEL,
      '111': { corpo: { display_phone_number: '+55', quality_rating: 'RED' } },
    });

    const itens = await conferirMeta(entrada(buscar));

    expect(itens).toContainEqual(
      expect.objectContaining({
        nivel: 'aviso',
        texto: expect.stringContaining('qualidade do numero RED'),
      }),
    );
  });

  it('segue a paginacao dos templates na mesma origem', async () => {
    const { buscar, chamadas } = graphFalsa({
      ...SAUDAVEL,
      '222/message_templates': {
        corpo: {
          data: [],
          paging: { next: `${RAIZ}/222/message_templates_p2?after=x` },
        },
      },
      '222/message_templates_p2': {
        corpo: {
          data: [
            {
              name: 'lembrete_consulta',
              language: 'pt_BR',
              status: 'APPROVED',
            },
          ],
        },
      },
    });

    const itens = await conferirMeta(entrada(buscar));

    expect(chamadas.some((c) => c.url.includes('message_templates_p2'))).toBe(
      true,
    );
    expect(niveis(itens)).not.toContain('erro');
  });

  it('nao manda o token para outra origem vinda da paginacao', async () => {
    const { buscar, chamadas } = graphFalsa({
      ...SAUDAVEL,
      '222/message_templates': {
        corpo: { data: [], paging: { next: 'https://outro.host/roubar' } },
      },
    });

    const itens = await conferirMeta(entrada(buscar));

    expect(chamadas.some((c) => c.url.includes('outro.host'))).toBe(false);
    expect(itens).toContainEqual(
      expect.objectContaining({
        nivel: 'erro',
        texto: expect.stringContaining('outra origem'),
      }),
    );
  });

  it('configuracao incompleta para antes de chamar a Meta', async () => {
    const { buscar, chamadas } = graphFalsa(SAUDAVEL);

    const itens = await conferirMeta(
      entrada(buscar, { token: '', wabaId: '' }),
    );

    expect(itens).toEqual([
      {
        nivel: 'erro',
        texto: 'configuracao incompleta: falta token, WABA id',
      },
    ]);
    expect(chamadas).toHaveLength(0);
  });

  it('sem templates locais, pula a comparacao', async () => {
    const { buscar, chamadas } = graphFalsa(SAUDAVEL);

    await conferirMeta(entrada(buscar, { templatesLocais: undefined }));

    expect(chamadas.some((c) => c.url.includes('message_templates'))).toBe(
      false,
    );
  });
});

describe('compararTemplates', () => {
  it('aprovado no painel e ausente na Meta e erro; pendente ausente e aviso', () => {
    const itens = compararTemplates(
      [
        { nome: 'a', idioma: 'pt_BR', status: StatusAprovacaoMeta.APROVADO },
        { nome: 'b', idioma: 'pt_BR', status: StatusAprovacaoMeta.PENDENTE },
      ],
      [],
    );

    expect(niveis(itens)).toEqual(['erro', 'aviso']);
  });

  it('status divergente aponta para a assinatura do webhook', () => {
    const [item] = compararTemplates(
      [{ nome: 'a', idioma: 'pt_BR', status: StatusAprovacaoMeta.APROVADO }],
      [{ name: 'a', language: 'pt_BR', status: 'PAUSED' }],
    );

    expect(item.nivel).toBe('aviso');
    expect(item.texto).toContain('message_template_status_update');
  });

  it('idioma diferente e outro template', () => {
    const itens = compararTemplates(
      [{ nome: 'a', idioma: 'pt_BR', status: StatusAprovacaoMeta.APROVADO }],
      [{ name: 'a', language: 'en_US', status: 'APPROVED' }],
    );

    expect(niveis(itens)).toEqual(['erro', 'info']);
  });
});

describe('explicarErroDaGraph', () => {
  it.each([
    [190, 401, /System User/],
    [100, 400, /META_WABA_ID/],
    [200, 403, /whatsapp_business_management/],
    [10, 403, /whatsapp_business_management/],
    [4, 400, /alguns minutos/],
    [undefined, 502, /erro interno/],
  ])('codigo %s', (codigo, status, esperado) => {
    expect(explicarErroDaGraph(codigo, status)).toMatch(esperado);
  });
});
