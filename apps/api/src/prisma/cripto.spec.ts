import { lerChave } from '../cripto/cripto';
import {
  aplicarCifragem,
  camposDoModelo,
  decifrarResultado,
} from './cripto';

const CHAVE = lerChave('ZGVzZW52b2x2aW1lbnRvLWNoYXZlLWxvY2FsLTMyYnk=');

const camposCliente = camposDoModelo('Cliente');

function abrir(valor: unknown): unknown {
  return decifrarResultado(valor, CHAVE);
}

describe('extension de cripto do Prisma (ETP15)', () => {
  describe('quais campos entram', () => {
    it('cobre os campos livres de cliente, mensagem e agendamento', () => {
      expect(camposDoModelo('Cliente')).toEqual([
        'nome',
        'email',
        'tratamento',
        'observacoes',
      ]);
      expect(camposDoModelo('Mensagem')).toEqual(['texto']);
      expect(camposDoModelo('Agendamento')).toEqual([
        'procedimento',
        'observacao',
      ]);
    });

    it('nao cifra `nome` de modelos que ordenam ou buscam por ele', () => {
      // `usuarios`, `dentistas`, `tags` e `campanhas` tem `nome` usado em
      // ordenacao e chave unica: cifrar por nome de campo quebraria tudo isso.
      for (const modelo of ['Usuario', 'Dentista', 'Tag', 'Campanha']) {
        expect(camposDoModelo(modelo)).toEqual([]);
      }
    });

    it('modelo desconhecido nao tem campo cifrado', () => {
      expect(camposDoModelo(undefined)).toEqual([]);
    });
  });

  describe('escrita', () => {
    it('cifra os campos do create e deixa os demais em claro', () => {
      const args = aplicarCifragem(
        'create',
        { data: { nome: 'Maria', telefone: '5511999', clinicaId: 'c1' } },
        camposCliente,
        CHAVE,
      );

      const data = (args.data as Record<string, unknown>);
      expect(data.telefone).toBe('5511999');
      expect(data.clinicaId).toBe('c1');
      expect(data.nome).not.toBe('Maria');
      expect(abrir(data.nome)).toBe('Maria');
    });

    it('cifra a forma `{ set: valor }` do update', () => {
      const args = aplicarCifragem(
        'update',
        { data: { observacoes: { set: 'Paciente ansioso' } } },
        camposCliente,
        CHAVE,
      );

      const set = (
        (args.data as Record<string, Record<string, unknown>>).observacoes
      ).set;
      expect(abrir(set)).toBe('Paciente ansioso');
    });

    it('apagar campo continua apagando, sem `null` cifrado', () => {
      const args = aplicarCifragem(
        'update',
        { data: { nome: null } },
        camposCliente,
        CHAVE,
      );

      expect((args.data as Record<string, unknown>).nome).toBeNull();
    });

    it('cifra cada item do createMany', () => {
      const args = aplicarCifragem(
        'createMany',
        { data: [{ nome: 'Ana' }, { nome: 'Bia' }] },
        camposCliente,
        CHAVE,
      );

      expect((args.data as unknown[]).map(abrir)).toEqual([
        { nome: 'Ana' },
        { nome: 'Bia' },
      ]);
    });

    it('cifra os dois lados do upsert', () => {
      const args = aplicarCifragem(
        'upsert',
        {
          where: { id: 'x' },
          create: { nome: 'Ana' },
          update: { nome: 'Bia' },
        },
        camposCliente,
        CHAVE,
      );

      expect(abrir(args.create)).toEqual({ nome: 'Ana' });
      expect(abrir(args.update)).toEqual({ nome: 'Bia' });
      // O `where` nunca e cifrado: nao ha consulta por campo cifrado.
      expect(args.where).toEqual({ id: 'x' });
    });

    it('nao cifra duas vezes o valor que ja veio cifrado', () => {
      const uma = aplicarCifragem(
        'create',
        { data: { nome: 'Ana' } },
        camposCliente,
        CHAVE,
      );
      const outra = aplicarCifragem('create', uma, camposCliente, CHAVE);

      expect(abrir((outra.data as Record<string, unknown>).nome)).toBe('Ana');
    });

    it('leitura nao mexe no `where`', () => {
      const args = aplicarCifragem(
        'findMany',
        { where: { nome: 'Ana' } },
        camposCliente,
        CHAVE,
      );

      expect(args.where).toEqual({ nome: 'Ana' });
    });
  });

  describe('leitura', () => {
    it('abre o que estiver marcado, em qualquer profundidade', () => {
      const cifrado = aplicarCifragem(
        'create',
        { data: { nome: 'Maria' } },
        camposCliente,
        CHAVE,
      ).data as Record<string, unknown>;

      const resultado = abrir({
        id: 'conversa-1',
        cliente: cifrado,
        mensagens: [{ texto: cifrado.nome }],
      });

      expect(resultado).toEqual({
        id: 'conversa-1',
        cliente: { nome: 'Maria' },
        mensagens: [{ texto: 'Maria' }],
      });
    });

    it('devolve Date e Buffer intactos', () => {
      const data = new Date('2026-08-19T12:00:00.000Z');
      const buffer = Buffer.from('abc');
      const resultado = abrir({ data, buffer }) as Record<string, unknown>;

      expect(resultado.data).toBe(data);
      expect(resultado.buffer).toBe(buffer);
    });

    it('valor em claro atravessa sem alteracao', () => {
      expect(abrir({ nome: 'Maria', idade: 34, ativo: true })).toEqual({
        nome: 'Maria',
        idade: 34,
        ativo: true,
      });
    });

    it('nulo continua nulo', () => {
      expect(abrir({ nome: null })).toEqual({ nome: null });
    });
  });
});
