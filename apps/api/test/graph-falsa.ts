/**
 * Graph API de mentira (Lote 2, item 16 do comparativo com o guia).
 *
 * Um servidor HTTP de verdade, numa porta local sorteada, que responde como a
 * Graph: `/{numero}/messages`, `/{numero}/media`, a consulta de midia e o
 * download do arquivo. Serve para o CI exercitar o MetaApiClient com o `fetch`
 * real — cabecalhos, multipart, corpo que nao e JSON, conexao pendurada —
 * coisas que um `jest.fn()` no lugar do `fetch` nunca pega.
 *
 * Os erros pre-prontos sao os que a Meta ja devolveu de verdade para este
 * projeto, com o corpo no formato dela.
 */
import {
  createServer,
  IncomingHttpHeaders,
  IncomingMessage,
  Server,
  ServerResponse,
} from 'node:http';
import { AddressInfo } from 'node:net';

export interface PedidoRecebido {
  metodo: string;
  caminho: string;
  cabecalhos: IncomingHttpHeaders;
  corpo: Buffer;
}

export interface RespostaProgramada {
  status: number;
  /** Vira JSON. */
  corpo?: unknown;
  /** Corpo cru, para simular pagina de erro de proxy ou JSON cortado. */
  corpoCru?: string;
  /** Espera antes de responder, para exercitar o teto de espera do cliente. */
  atrasoMs?: number;
}

function erroDaGraph(
  status: number,
  code: number,
  message: string,
  extra: Record<string, unknown> = {},
): RespostaProgramada {
  return {
    status,
    corpo: {
      error: {
        message,
        type: 'OAuthException',
        code,
        fbtrace_id: 'AbCdEfGhIjK',
        ...extra,
      },
    },
  };
}

/** Os erros da Meta que este projeto ja encontrou. */
export const ERROS_DA_META = {
  /** Texto livre fora da janela de 24h. */
  foraDaJanela: erroDaGraph(400, 131047, 'Re-engagement message', {
    error_data: {
      messaging_product: 'whatsapp',
      details:
        'Message failed to send because more than 24 hours have passed since the customer last replied to this number.',
    },
  }),
  /** Numero de teste mandando para quem nao esta na lista permitida. */
  foraDaListaDeTeste: erroDaGraph(
    400,
    131030,
    'Recipient phone number not in allowed list',
  ),
  /** Conta comercial impedida de falar com aquele pais. */
  paisRestrito: erroDaGraph(
    400,
    130497,
    'Business account is restricted from messaging users in this country.',
  ),
  /** Token vencido ou revogado. */
  tokenExpirado: erroDaGraph(
    401,
    190,
    'Error validating access token: Session has expired.',
    { error_subcode: 463 },
  ),
} satisfies Record<string, RespostaProgramada>;

/** Bytes de um JPEG minimo: o suficiente para a assinatura conferir. */
export const JPEG_FALSO = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9,
]);

export class GraphFalsa {
  readonly pedidos: PedidoRecebido[] = [];
  private readonly roteiro: RespostaProgramada[] = [];
  private servidor: Server | undefined;
  private contador = 0;
  url = '';

  async iniciar(): Promise<void> {
    this.servidor = createServer((pedido, resposta) => {
      void this.atender(pedido, resposta);
    });

    await new Promise<void>((pronto) =>
      this.servidor?.listen(0, '127.0.0.1', pronto),
    );

    const { port } = this.servidor.address() as AddressInfo;
    this.url = `http://127.0.0.1:${port}`;
  }

  async parar(): Promise<void> {
    const servidor = this.servidor;

    if (!servidor) return;

    // Conexoes penduradas pelos testes de teto nao podem segurar o Jest.
    servidor.closeAllConnections();
    await new Promise<void>((fim) => servidor.close(() => fim()));
  }

  /** As proximas respostas, na ordem; depois delas, o comportamento normal. */
  responder(...respostas: RespostaProgramada[]): void {
    this.roteiro.push(...respostas);
  }

  limpar(): void {
    this.pedidos.length = 0;
    this.roteiro.length = 0;
  }

  /**
   * `fetch` que manda para ca o que iria para graph.facebook.com. O resto do
   * caminho e o `fetch` do Node, sem nada trocado.
   */
  readonly fetch: typeof fetch = (entrada, init) =>
    fetch(
      String(entrada).replace('https://graph.facebook.com', this.url),
      init,
    );

  private async atender(
    pedido: IncomingMessage,
    resposta: ServerResponse,
  ): Promise<void> {
    const pedacos: Buffer[] = [];

    for await (const pedaco of pedido) {
      pedacos.push(pedaco as Buffer);
    }

    const caminho = pedido.url ?? '/';

    this.pedidos.push({
      metodo: pedido.method ?? 'GET',
      caminho,
      cabecalhos: pedido.headers,
      corpo: Buffer.concat(pedacos),
    });

    const programada = this.roteiro.shift() ?? this.padrao(pedido, caminho);

    if (programada.atrasoMs) {
      await new Promise((pronto) => setTimeout(pronto, programada.atrasoMs));
    }

    // O cliente pode ter desistido enquanto esperavamos.
    if (resposta.destroyed) return;

    if (Buffer.isBuffer(programada.corpo)) {
      resposta.writeHead(programada.status, { 'Content-Type': 'image/jpeg' });
      resposta.end(programada.corpo);
      return;
    }

    const corpo =
      programada.corpoCru ??
      (programada.corpo === undefined ? '' : JSON.stringify(programada.corpo));

    resposta.writeHead(programada.status, {
      'Content-Type':
        programada.corpoCru === undefined ? 'application/json' : 'text/html',
    });
    resposta.end(corpo);
  }

  /** Como a Graph responde quando da tudo certo. */
  private padrao(pedido: IncomingMessage, caminho: string): RespostaProgramada {
    if (!pedido.headers.authorization?.startsWith('Bearer ')) {
      return ERROS_DA_META.tokenExpirado;
    }

    this.contador += 1;

    if (pedido.method === 'POST' && caminho.endsWith('/messages')) {
      return {
        status: 200,
        corpo: {
          messaging_product: 'whatsapp',
          contacts: [{ input: '5511987654321', wa_id: '5511987654321' }],
          messages: [{ id: `wamid.FALSO-${this.contador}` }],
        },
      };
    }

    if (pedido.method === 'POST' && caminho.endsWith('/media')) {
      return { status: 200, corpo: { id: `midia-falsa-${this.contador}` } };
    }

    if (pedido.method === 'GET' && caminho.startsWith('/arquivos/')) {
      return { status: 200, corpo: JPEG_FALSO };
    }

    if (pedido.method === 'GET') {
      const mediaId = caminho.split('/').pop() ?? '';

      return {
        status: 200,
        corpo: {
          url: `${this.url}/arquivos/${mediaId}`,
          mime_type: 'image/jpeg',
          file_size: JPEG_FALSO.byteLength,
          id: mediaId,
          messaging_product: 'whatsapp',
        },
      };
    }

    return {
      status: 404,
      corpo: { error: { message: 'Rota falsa inexistente' } },
    };
  }
}
