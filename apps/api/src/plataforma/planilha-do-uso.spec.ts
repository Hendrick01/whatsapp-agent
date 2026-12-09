import { campo, planilhaDoUso } from './planilha-do-uso';
import type { UsoDaEmpresa, UsoDoMes } from './uso.service';

const empresa = (extra: Partial<UsoDaEmpresa> = {}): UsoDaEmpresa => ({
  id: 'e1',
  nome: 'Padaria São João',
  slug: 'padaria-sao-joao',
  ativa: true,
  fusoHorario: 'America/Sao_Paulo',
  periodo: {
    de: new Date('2026-12-01T03:00:00Z'),
    ate: new Date('2027-01-01T03:00:00Z'),
  },
  conversas: 12,
  mensagens: { recebidas: 40, enviadas: 30, falharam: 1 },
  custo: {
    cobradas: 201,
    gratuitas: 25,
    porCategoria: [
      { categoria: 'marketing', mensagens: 200, precoUnitario: 0.32, total: 64 },
      { categoria: 'utility', mensagens: 1, precoUnitario: 0.035, total: 0.04 },
    ],
    total: 64.04,
    incompleto: false,
    aguardandoMeta: 2,
  },
  teto: { valor: 50, proprio: false, acima: true },
  ...extra,
});

const uso = (empresas: UsoDaEmpresa[], extra: Partial<UsoDoMes> = {}): UsoDoMes => ({
  mes: '2026-12',
  precos: { marketing: 0.32, utility: 0.035 },
  tetoPadrao: 50,
  empresas,
  total: {
    conversas: 15,
    recebidas: 45,
    enviadas: 34,
    falharam: 1,
    cobradas: 211,
    gratuitas: 25,
    aguardandoMeta: 2,
    custo: 64.39,
    incompleto: false,
    acimaDoTeto: 1,
  },
  ...extra,
});

const ler = (csv: string) =>
  csv
    .replace(/^\uFEFF/, '')
    .split('\r\n')
    .filter(Boolean)
    .map((linha) => linha.split(';'));

describe('planilha do uso (Lote 9)', () => {
  it('abre certo no Excel em portugues: BOM, ponto e virgula, CRLF', () => {
    const csv = planilhaDoUso(uso([empresa()]));

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(csv.replace(/\r\n/g, '')).not.toMatch(/\n/);
    expect(ler(csv)[0].slice(0, 3)).toEqual(['Mês', 'Empresa', 'Endereço']);
  });

  it('uma linha por empresa, com reais em virgula e colunas por categoria', () => {
    const [cabecalho, linha] = ler(planilhaDoUso(uso([empresa()])));
    const valor = (coluna: string) => linha[cabecalho.indexOf(coluna)];

    expect(valor('Empresa')).toBe('Padaria São João');
    expect(valor('Conversas')).toBe('12');
    expect(valor('Recusadas pela Meta')).toBe('1');
    expect(valor('Aguardando a Meta')).toBe('2');
    expect(valor('Marketing (mensagens)')).toBe('200');
    expect(valor('Marketing (R$)')).toBe('64,00');
    expect(valor('Utilidade (R$)')).toBe('0,04');
    expect(valor('Custo estimado (R$)')).toBe('64,04');
    expect(valor('Teto (R$)')).toBe('50,00');
    expect(valor('Teto')).toBe('Padrão da plataforma');
    expect(valor('Passou do teto')).toBe('Sim');
  });

  it('a ultima linha soma o mes, inclusive por categoria', () => {
    const outra = empresa({
      id: 'e2',
      nome: 'Loja',
      custo: {
        cobradas: 10,
        gratuitas: 0,
        porCategoria: [
          { categoria: 'utility', mensagens: 10, precoUnitario: 0.035, total: 0.35 },
        ],
        total: 0.35,
        incompleto: false,
        aguardandoMeta: 0,
      },
      teto: { valor: null, proprio: true, acima: false },
    });
    const linhas = ler(planilhaDoUso(uso([empresa(), outra])));
    const [cabecalho] = linhas;
    const total = linhas[linhas.length - 1];
    const valor = (coluna: string) => total[cabecalho.indexOf(coluna)];

    expect(linhas).toHaveLength(4);
    expect(valor('Empresa')).toBe('Total');
    expect(valor('Utilidade (mensagens)')).toBe('11');
    expect(valor('Utilidade (R$)')).toBe('0,39');
    // A Loja nao usou marketing: 0, e nao vazio.
    expect(linhas[2][cabecalho.indexOf('Marketing (R$)')]).toBe('0,00');
    expect(valor('Custo estimado (R$)')).toBe('64,39');
    expect(valor('Passou do teto')).toBe('1 empresa(s)');
    // Teto proprio zerado: sem valor e marcado como proprio.
    expect(linhas[2][cabecalho.indexOf('Teto (R$)')]).toBe('');
    expect(linhas[2][cabecalho.indexOf('Teto')]).toBe('Próprio');
  });

  it('categoria sem preco ganha coluna, sem valor em reais', () => {
    const nova = empresa({
      custo: {
        ...empresa().custo,
        porCategoria: [
          { categoria: 'categoria_nova', mensagens: 3, precoUnitario: null, total: null },
        ],
        incompleto: true,
      },
    });
    const linhas = ler(planilhaDoUso(uso([nova])));
    const [cabecalho, linha] = linhas;
    const total = linhas[linhas.length - 1];

    expect(cabecalho).toContain('categoria_nova (mensagens)');
    expect(linha[cabecalho.indexOf('categoria_nova (mensagens)')]).toBe('3');
    expect(linha[cabecalho.indexOf('categoria_nova (R$)')]).toBe('');
    expect(total[cabecalho.indexOf('categoria_nova (R$)')]).toBe('');
    expect(linha[cabecalho.indexOf('Falta preço de categoria')]).toBe('Sim');
  });

  it('nome com separador ou aspas vai entre aspas', () => {
    expect(campo('Padaria; Filial "Centro"')).toBe('"Padaria; Filial ""Centro"""');
    expect(campo(12)).toBe('12');
  });

  it('nome que viraria formula no Excel ganha apostrofo', () => {
    expect(campo('=HYPERLINK("http://x")')).toBe('"\'=HYPERLINK(""http://x"")"');
    expect(campo('+55 Loja')).toBe("'+55 Loja");
    expect(campo('-desconto')).toBe("'-desconto");
    expect(campo('@loja')).toBe("'@loja");
    expect(campo('Loja')).toBe('Loja');
  });
});
