import { parametros } from '../automacoes/regras';
import {
  indicesDoTexto,
  PARAMETROS_DAS_AUTOMACOES,
  preencher,
  problemaNaNumeracao,
  quantidadeDeParametros,
  TEMPLATES_DAS_AUTOMACOES,
} from './placeholders';

const LEMBRETE =
  'Olá, {{1}}! Passando para lembrar da sua consulta amanhã, {{2}}, na {{3}}.';

describe('placeholders de template (ETP2)', () => {
  describe('leitura do texto', () => {
    it('acha os indices em ordem', () => {
      expect(indicesDoTexto(LEMBRETE)).toEqual([1, 2, 3]);
      expect(quantidadeDeParametros(LEMBRETE)).toBe(3);
    });

    it('conta o mesmo indice repetido uma vez so', () => {
      // A Meta manda um valor por indice, nao um por ocorrencia.
      expect(quantidadeDeParametros('Oi {{1}}, tudo bem {{1}}?')).toBe(1);
    });

    it('texto sem placeholder nao precisa de valor nenhum', () => {
      expect(quantidadeDeParametros('Estamos fechados hoje.')).toBe(0);
    });

    it('ignora chaves que nao sao placeholder', () => {
      expect(quantidadeDeParametros('custa {{ }} ou {x} ou {{a}}')).toBe(0);
    });
  });

  describe('numeracao', () => {
    it('aceita a numeracao correta', () => {
      expect(problemaNaNumeracao(LEMBRETE)).toBeNull();
      expect(problemaNaNumeracao('sem placeholder')).toBeNull();
    });

    it('recusa numeracao com furo, que a Meta rejeita no cadastro', () => {
      expect(problemaNaNumeracao('Oi {{1}}, dia {{3}}')).toMatch(/sem pular/);
    });

    it('recusa numeracao que nao comeca em 1', () => {
      expect(problemaNaNumeracao('Oi {{2}}')).not.toBeNull();
    });
  });

  describe('previa', () => {
    it('substitui na ordem', () => {
      expect(preencher(LEMBRETE, ['Maria', 'terça às 14h', 'Clínica Modelo'])).toBe(
        'Olá, Maria! Passando para lembrar da sua consulta amanhã, terça às 14h, na Clínica Modelo.',
      );
    });

    it('valor faltando mantem o placeholder visivel, em vez de sumir', () => {
      // O atendente precisa ver o que ainda falta preencher.
      expect(preencher('Oi {{1}}, dia {{2}}', ['Maria'])).toBe(
        'Oi Maria, dia {{2}}',
      );
      expect(preencher('Oi {{1}}', [''])).toBe('Oi {{1}}');
    });
  });

  describe('contrato com as automacoes da ETP14', () => {
    it('cobre os tres templates que as regras disparam', () => {
      expect(TEMPLATES_DAS_AUTOMACOES).toEqual([
        'lembrete_consulta',
        'retorno_falta',
        'pesquisa_satisfacao',
      ]);
    });

    // Cruza o mapa com os construtores de verdade em `automacoes/regras.ts`. Se
    // alguem mudar um dos dois lados sem o outro, este teste cai — que e o
    // ponto: o erro so apareceria na vespera da consulta de um paciente.
    it.each([
      ['lembrete_consulta', parametros.lembrete('Maria', 'terça', 'Clínica')],
      ['retorno_falta', parametros.falta('Maria', 'terça')],
      ['pesquisa_satisfacao', parametros.pesquisa('Maria', 'Clínica')],
    ])('%s manda a quantidade que o mapa declara', (nome, valores) => {
      expect(valores).toHaveLength(PARAMETROS_DAS_AUTOMACOES[nome]);
    });

    it('confirmacao_agendamento nao entra: nenhuma regra a usa', () => {
      expect(PARAMETROS_DAS_AUTOMACOES.confirmacao_agendamento).toBeUndefined();
    });
  });
});
