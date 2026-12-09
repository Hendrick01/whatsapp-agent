import { TipoMensagem } from '@prisma/client';
import { conteudoConfere, nomeDoUpload, regraDeEnvio } from './envio-de-midia';

describe('regraDeEnvio', () => {
  it('mapeia o tipo do arquivo para o tipo da Meta, com o teto de cada um', () => {
    expect(regraDeEnvio('image/jpeg')).toMatchObject({
      tipoNaMeta: 'image',
      tipoMensagem: TipoMensagem.IMAGEM,
      limiteBytes: 5 * 1024 * 1024,
    });
    expect(regraDeEnvio('audio/ogg; codecs=opus')).toMatchObject({
      tipoNaMeta: 'audio',
      aceitaLegenda: false,
    });
    expect(regraDeEnvio('application/pdf')).toMatchObject({
      tipoNaMeta: 'document',
      tipoMensagem: TipoMensagem.DOCUMENTO,
    });
  });

  it('fica de fora o que a Meta recusaria ou mostraria diferente', () => {
    expect(regraDeEnvio('image/gif')).toBeUndefined();
    expect(regraDeEnvio('image/webp')).toBeUndefined();
    expect(regraDeEnvio('text/html')).toBeUndefined();
    expect(regraDeEnvio(undefined)).toBeUndefined();
  });
});

describe('conteudoConfere', () => {
  const bytes = (...valores: number[]) => Buffer.from(valores);

  it.each([
    ['image/jpeg', bytes(0xff, 0xd8, 0xff, 0xe0)],
    ['image/png', bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)],
    ['application/pdf', Buffer.from('%PDF-1.7')],
    ['audio/ogg', Buffer.from('OggS')],
    ['audio/amr', Buffer.from('#!AMR\n')],
    ['audio/mpeg', Buffer.from('ID3')],
    ['audio/mpeg', bytes(0xff, 0xfb, 0x90)],
    ['audio/aac', bytes(0xff, 0xf1, 0x50)],
    ['video/mp4', Buffer.from('\u0000\u0000\u0000\u0018ftypmp42', 'latin1')],
    [
      'application/msword',
      bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1),
    ],
    [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      bytes(0x50, 0x4b, 0x03, 0x04),
    ],
    ['text/plain', Buffer.from('Orcamento do implante')],
  ])('%s com a assinatura certa passa', (mime, conteudo) => {
    expect(conteudoConfere(conteudo, mime)).toBe(true);
  });

  it('HTML com nome de imagem nao passa', () => {
    expect(conteudoConfere(Buffer.from('<html>'), 'image/png')).toBe(false);
    expect(conteudoConfere(Buffer.from('<html>'), 'image/jpeg')).toBe(false);
  });

  it('binario declarado como texto nao passa', () => {
    expect(conteudoConfere(bytes(0x41, 0x00, 0x42), 'text/plain')).toBe(false);
  });

  it('tipo fora da lista nunca confere', () => {
    expect(conteudoConfere(Buffer.from('GIF89a'), 'image/gif')).toBe(false);
  });
});

describe('nomeDoUpload', () => {
  it('desfaz o latin1 do multer quando o nome era UTF-8', () => {
    const lido = Buffer.from('orçamento.pdf', 'utf8').toString('latin1');

    expect(nomeDoUpload(lido)).toBe('orçamento.pdf');
  });

  it('nome que ja estava certo fica como esta', () => {
    expect(nomeDoUpload('raio-x.jpg')).toBe('raio-x.jpg');
    expect(nomeDoUpload('orçamento.pdf')).toBe('orçamento.pdf');
  });
});
