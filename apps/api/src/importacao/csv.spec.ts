import { decodificar, detectarSeparador, lerCsv } from './csv';

describe('leitor de CSV da importacao (Lote 10)', () => {
  describe('detectarSeparador', () => {
    it('Excel brasileiro usa ponto e virgula', () => {
      expect(detectarSeparador('Nome;Telefone;Cidade\nAna;11;SP')).toBe(';');
    });

    it('exportacao de sistema usa virgula', () => {
      expect(detectarSeparador('nome,telefone\nAna,11')).toBe(',');
    });

    it('conta so fora de aspas e so na primeira linha', () => {
      expect(detectarSeparador('"a;b;c",d,e\nx;y;z;w;v')).toBe(',');
    });

    it('aceita tabulacao', () => {
      expect(detectarSeparador('nome\ttelefone')).toBe('\t');
    });
  });

  describe('lerCsv', () => {
    it('separa cabecalho e registros, com o numero da linha', () => {
      const csv = lerCsv('Nome;Telefone\r\nAna;11999990000\r\nBia;11888880000\r\n');

      expect(csv.separador).toBe(';');
      expect(csv.cabecalho).toEqual(['Nome', 'Telefone']);
      expect(csv.registros).toEqual([
        { linha: 2, campos: ['Ana', '11999990000'] },
        { linha: 3, campos: ['Bia', '11888880000'] },
      ]);
    });

    it('aspas guardam separador, aspas e quebra de linha', () => {
      const csv = lerCsv(
        'nome;obs;fim\n"Silva; Ana";"disse ""oi""\r\ne saiu";x\nBia;;y\n',
      );

      expect(csv.registros).toEqual([
        { linha: 2, campos: ['Silva; Ana', 'disse "oi"\ne saiu', 'x'] },
        // O registro anterior ocupou as linhas 2 e 3.
        { linha: 4, campos: ['Bia', '', 'y'] },
      ]);
    });

    it('pula linhas vazias e as de so separadores que o Excel deixa', () => {
      const csv = lerCsv('a;b\n\nx;y\n;;\n;\n');

      expect(csv.registros).toEqual([{ linha: 3, campos: ['x', 'y'] }]);
    });

    it('ultimo registro sem quebra de linha no fim', () => {
      expect(lerCsv('a,b\n1,2').registros).toEqual([
        { linha: 2, campos: ['1', '2'] },
      ]);
    });

    it('tira o BOM do "CSV UTF-8"', () => {
      expect(lerCsv('\uFEFFtelefone;nome\n1;2').cabecalho).toEqual([
        'telefone',
        'nome',
      ]);
    });

    it('arquivo vazio nao quebra', () => {
      expect(lerCsv('')).toEqual({
        separador: ',',
        cabecalho: [],
        registros: [],
      });
    });
  });

  describe('decodificar', () => {
    it('le UTF-8 e tira o BOM', () => {
      const bytes = new Uint8Array([
        0xef, 0xbb, 0xbf, ...Buffer.from('João;São Paulo', 'utf8'),
      ]);

      expect(decodificar(bytes)).toBe('João;São Paulo');
    });

    it('cai para Windows-1252 quando os bytes nao sao UTF-8', () => {
      // "João" salvo pelo Excel como "CSV (separado por vírgulas)".
      const bytes = new Uint8Array([0x4a, 0x6f, 0xe3, 0x6f, 0x3b, 0x80]);

      expect(decodificar(bytes)).toBe('João;€');
    });

    it('le aspas curvas, travessao e reticencias do Excel em qualquer Node', () => {
      // O TextDecoder do Node 20 le 0x80 a 0x9F como Latin-1 (controles).
      const bytes = new Uint8Array([
        0x93, 0x4f, 0x69, 0x94, 0x20, 0x96, 0x20, 0x85, 0x20, 0x99, 0x81, 0xff,
      ]);

      expect(decodificar(bytes)).toBe('\u201cOi\u201d \u2013 \u2026 \u2122\u0081\u00ff');
    });
  });
});
