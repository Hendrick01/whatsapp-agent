import { BadRequestException } from '@nestjs/common';
import { textoDaPlanilha } from './arquivo';

describe('planilha enviada como arquivo (Lote 10)', () => {
  it('planilha que nao veio fica de fora', () => {
    expect(textoDaPlanilha(undefined, 'clientes')).toBeUndefined();
  });

  it('CSV do Excel em windows-1252 vira texto com acento', () => {
    const bytes = Buffer.from('nome;telefone\r\nJo\xe3o;11999998888\r\n', 'latin1');

    expect(textoDaPlanilha(bytes, 'clientes')).toBe(
      'nome;telefone\r\nJoão;11999998888\r\n',
    );
  });

  it.each([
    ['xlsx', [0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]],
    ['xls antigo', [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1]],
  ])('recusa o formato do Excel (%s) dizendo como salvar em CSV', (_formato, inicio) => {
    const bytes = Buffer.from([...inicio, 0x00, 0x00]);

    expect(() => textoDaPlanilha(bytes, 'historico')).toThrow(BadRequestException);
    expect(() => textoDaPlanilha(bytes, 'historico')).toThrow(
      /planilha de histórico.*CSV UTF-8/,
    );
  });
});
