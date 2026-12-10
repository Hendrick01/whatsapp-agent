import { StatusFunil } from '@prisma/client';
import { ClienteDaPlanilha } from './planilhas';
import {
  chaveDaMensagem,
  ClienteExistente,
  EntradaDoPlano,
  planejarClientes,
  planejarHistorico,
} from './plano';

const AGORA = new Date('2026-12-09T15:00:00Z');
const CORTE = new Date('2024-12-09T15:00:00Z');

function item(parcial: Partial<ClienteDaPlanilha> = {}): ClienteDaPlanilha {
  return { linha: 2, telefone: '5511999998888', etiquetas: [], ...parcial };
}

function existente(parcial: Partial<ClienteExistente> = {}): ClienteExistente {
  return {
    id: 'cliente-1',
    telefone: '5511999998888',
    nome: null,
    email: null,
    cidade: null,
    observacoes: null,
    contatoAnteriorEm: null,
    tagIds: [],
    ...parcial,
  };
}

function planejar(parcial: Partial<EntradaDoPlano>) {
  return planejarClientes({
    itens: [],
    existentes: new Map(),
    etiquetas: new Map(),
    corteDoLead: CORTE,
    prazoDoLeadMeses: 24,
    fuso: 'America/Sao_Paulo',
    agora: AGORA,
    ...parcial,
  });
}

describe('plano da importacao de clientes (Lote 10)', () => {
  it('telefone novo vira cliente novo, como novo lead', () => {
    const plano = planejar({
      itens: [item({ nome: 'Ana', email: 'ana@x.com', etiquetas: ['VIP'] })],
    });

    expect(plano.criar).toEqual([
      {
        linha: 2,
        telefone: '5511999998888',
        nome: 'Ana',
        email: 'ana@x.com',
        etiquetas: ['VIP'],
        statusFunil: StatusFunil.NOVO_LEAD,
        criadoEm: AGORA,
        contatoAnteriorEm: null,
      },
    ]);
    expect(plano.etiquetasNovas).toEqual(['VIP']);
  });

  it('a etapa da planilha vale para quem e novo', () => {
    const plano = planejar({
      itens: [item({ etapa: StatusFunil.ORCAMENTO })],
    });

    expect(plano.criar[0].statusFunil).toBe(StatusFunil.ORCAMENTO);
  });

  it('cadastro nasce na data mais antiga e guarda o ultimo contato', () => {
    const plano = planejar({
      itens: [
        item({
          clienteDesde: new Date('2023-05-01T03:00:00Z'),
          ultimoContato: new Date('2026-10-01T13:00:00Z'),
        }),
      ],
      historico: new Map([
        [
          '5511999998888',
          {
            primeira: new Date('2023-02-01T12:00:00Z'),
            ultima: new Date('2026-11-20T12:00:00Z'),
          },
        ],
      ]),
    });

    expect(plano.criar[0]).toMatchObject({
      criadoEm: new Date('2023-02-01T12:00:00Z'),
      contatoAnteriorEm: new Date('2026-11-20T12:00:00Z'),
    });
  });

  it('ultimo contato antes do prazo da LGPD fica de fora', () => {
    const plano = planejar({
      itens: [
        item({ linha: 7, ultimoContato: new Date('2024-01-10T12:00:00Z') }),
      ],
    });

    expect(plano.criar).toEqual([]);
    expect(plano.foraDoPrazo).toEqual([
      {
        linha: 7,
        telefone: '5511999998888',
        motivo:
          'último contato em 10/01/2024, além dos 24 meses que a LGPD deixa guardar',
      },
    ]);
  });

  it('sem data nenhuma, entra: o prazo comeca na importacao', () => {
    expect(planejar({ itens: [item()] }).criar).toHaveLength(1);
  });

  it('quem ja existe so ganha o que falta, sem sobrescrever', () => {
    const plano = planejar({
      itens: [
        item({
          nome: 'Ana da planilha',
          email: 'ana@x.com',
          cidade: 'Santos',
          etapa: StatusFunil.PERDIDO,
          ultimoContato: new Date('2026-10-01T13:00:00Z'),
        }),
      ],
      existentes: new Map([
        ['5511999998888', existente({ nome: 'Ana', cidade: null })],
      ]),
    });

    expect(plano.criar).toEqual([]);
    expect(plano.completar).toEqual([
      {
        id: 'cliente-1',
        linha: 2,
        telefone: '5511999998888',
        // O nome que a equipe ja tinha fica; a etapa nao entra.
        dados: {
          email: 'ana@x.com',
          cidade: 'Santos',
          contatoAnteriorEm: new Date('2026-10-01T13:00:00Z'),
        },
        etiquetas: [],
      },
    ]);
  });

  it('reconhece quem ja existe sem o nono', () => {
    const plano = planejar({
      itens: [item({ telefone: '5595991110295', nome: 'Bia' })],
      existentes: new Map([
        ['559591110295', existente({ telefone: '559591110295' })],
      ]),
    });

    expect(plano.criar).toEqual([]);
    expect(plano.completar[0]).toMatchObject({
      id: 'cliente-1',
      telefone: '559591110295',
      dados: { nome: 'Bia' },
    });
  });

  it('existente fora do prazo nao sai: o cadastro e daqui', () => {
    const plano = planejar({
      itens: [item({ ultimoContato: new Date('2020-01-01T12:00:00Z') })],
      existentes: new Map([['5511999998888', existente()]]),
    });

    expect(plano.foraDoPrazo).toEqual([]);
    expect(plano.completar).toHaveLength(1);
  });

  it('liga so as etiquetas que faltam, sem diferenciar caixa', () => {
    const plano = planejar({
      itens: [item({ etiquetas: ['vip', 'Retorno', 'Nova'] })],
      existentes: new Map([
        ['5511999998888', existente({ tagIds: ['tag-vip'] })],
      ]),
      etiquetas: new Map([
        ['vip', 'tag-vip'],
        ['retorno', 'tag-retorno'],
      ]),
    });

    expect(plano.completar[0].etiquetas).toEqual(['Retorno', 'Nova']);
    expect(plano.etiquetasNovas).toEqual(['Nova']);
  });

  it('nada a acrescentar conta como sem mudanca', () => {
    const plano = planejar({
      itens: [item({ nome: 'Ana', etiquetas: ['VIP'] })],
      existentes: new Map([
        ['5511999998888', existente({ nome: 'Ana', tagIds: ['tag-vip'] })],
      ]),
      etiquetas: new Map([['vip', 'tag-vip']]),
    });

    expect(plano).toMatchObject({ criar: [], completar: [], semMudanca: 1 });
  });

  it('etiqueta nova repetida em varias linhas e criada uma vez', () => {
    const plano = planejar({
      itens: [
        item({ etiquetas: ['Indicação'] }),
        item({ linha: 3, telefone: '5511988887777', etiquetas: ['indicação'] }),
      ],
    });

    expect(plano.etiquetasNovas).toEqual(['Indicação']);
  });
});

describe('plano do historico importado (Lote 10)', () => {
  const mensagem = (telefone: string, texto: string, minuto = 0) => ({
    linha: 2,
    telefone,
    enviadaEm: new Date(Date.UTC(2026, 10, 1, 12, minuto)),
    doCliente: true,
    texto,
  });

  it('separa o que entra, o que ja estava e o de quem ficou de fora', () => {
    const jaEstava = mensagem('5511999998888', 'oi');
    const plano = planejarHistorico({
      mensagens: [
        jaEstava,
        mensagem('5511999998888', 'quero marcar', 1),
        mensagem('5511988887777', 'bom dia'),
        // Repetida no proprio arquivo.
        mensagem('5511988887777', 'bom dia'),
        mensagem('5521977776666', 'faz tempo'),
      ],
      dono: (telefone) =>
        ({ '5511999998888': 'cliente-1', '5511988887777': '5511988887777' })[
          telefone
        ] ?? null,
      jaImportadas: new Set([chaveDaMensagem('cliente-1', jaEstava)]),
    });

    expect(plano.gravar.map((m) => m.texto)).toEqual(['quero marcar', 'bom dia']);
    expect(plano.jaImportadas).toBe(2);
    expect(plano.foraDoPrazo).toBe(1);
  });

  it('o mesmo texto de outro lado ou em outra hora e outra mensagem', () => {
    const base = mensagem('5511999998888', 'ok');
    const plano = planejarHistorico({
      mensagens: [base, { ...base, doCliente: false }, mensagem('5511999998888', 'ok', 5)],
      dono: () => 'cliente-1',
      jaImportadas: new Set(),
    });

    expect(plano.gravar).toHaveLength(3);
  });
});
