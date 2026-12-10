import { StatusFunil } from '@prisma/client';
import {
  lerClientes,
  lerData,
  lerEtiquetas,
  lerHistorico,
  lerTelefone,
  normalizarCabecalho,
} from './planilhas';

const opcoes = {
  fuso: 'America/Sao_Paulo',
  agora: new Date('2026-12-09T15:00:00Z'),
};

describe('planilhas da importacao (Lote 10)', () => {
  describe('lerTelefone', () => {
    it.each([
      ['(11) 99999-8888', '5511999998888'],
      ['11 99999 8888', '5511999998888'],
      ['+55 11 99999-8888', '5511999998888'],
      ['5511999998888', '5511999998888'],
      ['011 99999-8888', '5511999998888'],
      ['0055 11 99999-8888', '5511999998888'],
      // Celular antigo, como a Meta devolve no wa_id, e fixo.
      ['559591110295', '559591110295'],
      ['(11) 3333-4444', '551133334444'],
      // Outro pais, so com o + na frente.
      ['+351 912 345 678', '351912345678'],
      ['+1 (415) 555-0100', '14155550100'],
    ])('%s vira %s', (entrada, esperado) => {
      expect(lerTelefone(entrada)).toBe(esperado);
    });

    it.each([
      '',
      'sem numero',
      '9999-8888',
      // 9 digitos depois do DDD tem de comecar com 9.
      '(11) 89999-8888',
      // DDD nao comeca com 0.
      '+55 01 99999-8888',
      // 12 digitos sem 55 e sem +: provavel erro de digitacao.
      '351912345678',
    ])('recusa "%s"', (entrada) => {
      expect(lerTelefone(entrada)).toBeNull();
    });
  });

  describe('lerData', () => {
    it('dd/mm/aaaa sem hora e a meia-noite da empresa', () => {
      expect(lerData('05/03/2024', opcoes)).toEqual(
        new Date('2024-03-05T03:00:00Z'),
      );
    });

    it('com hora, no fuso da empresa', () => {
      expect(
        lerData('05/03/2024 14:30', { ...opcoes, fuso: 'America/Manaus' }),
      ).toEqual(new Date('2024-03-05T18:30:00Z'));
      expect(lerData('5/3/24 9:05:07', opcoes)).toEqual(
        new Date('2024-03-05T12:05:07Z'),
      );
    });

    it('ISO com fuso respeita o fuso dela', () => {
      expect(lerData('2024-03-05T14:30:00Z', opcoes)).toEqual(
        new Date('2024-03-05T14:30:00Z'),
      );
      expect(lerData('2024-03-05 14:30:00-04:00', opcoes)).toEqual(
        new Date('2024-03-05T18:30:00Z'),
      );
      expect(lerData('2024-03-05', opcoes)).toEqual(
        new Date('2024-03-05T03:00:00Z'),
      );
    });

    it('aponta o motivo quando nao da para ler', () => {
      expect(lerData('03/25/2024', opcoes)).toMatch(/formato mês\/dia/);
      expect(lerData('31/02/2024', opcoes)).toMatch(/não existe/);
      expect(lerData('05/03/2024 25:00', opcoes)).toMatch(/hora/);
      expect(lerData('ontem', opcoes)).toMatch(/fora do formato/);
      expect(lerData('10/12/2026', opcoes)).toMatch(/no futuro/);
    });
  });

  it('normalizarCabecalho tira acento, caixa e pontuacao', () => {
    expect(normalizarCabecalho(' Último Contato ')).toBe('ultimo contato');
    expect(normalizarCabecalho('E-mail')).toBe('e mail');
    expect(normalizarCabecalho('Nº do WhatsApp')).toBe('n do whatsapp');
  });

  it('lerEtiquetas separa por virgula, ponto e virgula ou barra, sem repetir', () => {
    expect(lerEtiquetas(' VIP, Retorno ;vip | Indicação  amiga ,')).toEqual([
      'VIP',
      'Retorno',
      'Indicação amiga',
    ]);
  });

  describe('lerClientes', () => {
    it('le os apelidos de coluna e ignora as desconhecidas', () => {
      const leitura = lerClientes(
        [
          'Nome Completo;Celular;E-mail;Município;Etiquetas;Etapa;Cliente desde;Último contato;Saldo',
          'Ana Souza;(11) 99999-8888;Ana@Exemplo.com;São Paulo;VIP, Retorno;Orçamento;10/01/2023;20/11/2026 10:00;12,50',
        ].join('\r\n'),
        opcoes,
      );

      expect(leitura.erros).toEqual([]);
      expect(leitura.avisos).toEqual([]);
      expect(leitura.colunasIgnoradas).toEqual(['Saldo']);
      expect(leitura.itens).toEqual([
        {
          linha: 2,
          telefone: '5511999998888',
          nome: 'Ana Souza',
          email: 'ana@exemplo.com',
          cidade: 'São Paulo',
          etiquetas: ['VIP', 'Retorno'],
          etapa: StatusFunil.ORCAMENTO,
          clienteDesde: new Date('2023-01-10T03:00:00Z'),
          ultimoContato: new Date('2026-11-20T13:00:00Z'),
        },
      ]);
    });

    it('sem a coluna do telefone, nada entra', () => {
      expect(lerClientes('nome;cidade\nAna;SP', opcoes).erros).toEqual([
        { linha: 1, motivo: 'falta a coluna "telefone" no cabeçalho' },
      ]);
    });

    it('telefone invalido ou repetido e erro da linha', () => {
      const leitura = lerClientes(
        [
          'telefone,nome',
          '11999998888,Ana',
          ',Sem numero',
          '123,Curto',
          // O mesmo celular sem o nono: e a Ana de novo.
          '551199998888,Ana de novo',
        ].join('\n'),
        opcoes,
      );

      expect(leitura.itens.map((c) => c.nome)).toEqual(['Ana']);
      expect(leitura.erros).toEqual([
        { linha: 3, motivo: 'telefone vazio' },
        { linha: 4, motivo: 'telefone "123" inválido' },
        { linha: 5, motivo: 'telefone repetido (já está na linha 2)' },
      ]);
    });

    it('campo que nao da para ler vira aviso e a linha entra sem ele', () => {
      const leitura = lerClientes(
        [
          'telefone;email;etapa;cliente desde',
          '11999998888;nao-e-email;Fidelizado;31/02/2023',
        ].join('\n'),
        opcoes,
      );

      expect(leitura.erros).toEqual([]);
      expect(leitura.itens).toEqual([
        { linha: 2, telefone: '5511999998888', etiquetas: [] },
      ]);
      expect(leitura.avisos.map((a) => a.motivo)).toEqual([
        'e-mail "nao-e-email" inválido ficou de fora',
        'etapa "Fidelizado" desconhecida; fica como novo lead',
        'data "31/02/2023" não existe; o campo ficou de fora',
      ]);
    });

    it('limita etiquetas a 10 de ate 40 caracteres', () => {
      const muitas = Array.from({ length: 12 }, (_, i) => `e${i}`).join(',');
      const leitura = lerClientes(
        `telefone;etiquetas\n11999998888;"${muitas},${'x'.repeat(41)}"`,
        opcoes,
      );

      expect(leitura.itens[0].etiquetas).toHaveLength(10);
      expect(leitura.avisos).toHaveLength(2);
    });
  });

  describe('lerHistorico', () => {
    it('le quem escreveu e o nome de quem respondeu', () => {
      const leitura = lerHistorico(
        [
          'Telefone;Data e hora;Remetente;Mensagem',
          '11999998888;05/03/2024 14:30;Cliente;Oi, quero marcar',
          '11999998888;05/03/2024 14:32;Ana;"Claro!\nQual dia?"',
          '11999998888;05/03/2024 14:33;Enviada;Mensagem automática',
          '11999998888;05/03/2024 14:35;recebida;Amanhã',
        ].join('\n'),
        opcoes,
      );

      expect(leitura.erros).toEqual([]);
      expect(leitura.itens).toEqual([
        {
          linha: 2,
          telefone: '5511999998888',
          enviadaEm: new Date('2024-03-05T17:30:00Z'),
          doCliente: true,
          texto: 'Oi, quero marcar',
        },
        {
          linha: 3,
          telefone: '5511999998888',
          enviadaEm: new Date('2024-03-05T17:32:00Z'),
          doCliente: false,
          autor: 'Ana',
          texto: 'Claro!\nQual dia?',
        },
        {
          linha: 5,
          telefone: '5511999998888',
          enviadaEm: new Date('2024-03-05T17:33:00Z'),
          doCliente: false,
          texto: 'Mensagem automática',
        },
        {
          linha: 6,
          telefone: '5511999998888',
          enviadaEm: new Date('2024-03-05T17:35:00Z'),
          doCliente: true,
          texto: 'Amanhã',
        },
      ]);
    });

    it('as quatro colunas sao obrigatorias', () => {
      expect(
        lerHistorico('telefone;data;texto\n1;2;3', opcoes).erros,
      ).toEqual([{ linha: 1, motivo: 'falta a coluna "de" no cabeçalho' }]);
    });

    it('linha sem data, sem remetente ou sem texto fica de fora', () => {
      const leitura = lerHistorico(
        [
          'telefone,data,de,texto',
          '11999998888,,cliente,oi',
          '11999998888,05/03/2024,,oi',
          '11999998888,05/03/2024,cliente,',
          `11999998888,05/03/2024,cliente,${'x'.repeat(4097)}`,
          'abc,05/03/2024,cliente,oi',
        ].join('\n'),
        opcoes,
      );

      expect(leitura.itens).toEqual([]);
      expect(leitura.erros.map((e) => [e.linha, e.motivo])).toEqual([
        [2, 'data vazia'],
        [3, 'coluna "de" vazia: não dá para saber quem escreveu'],
        [4, 'mensagem sem texto'],
        [5, 'mensagem com mais de 4096 caracteres'],
        [6, 'telefone "abc" inválido'],
      ]);
    });
  });
});
