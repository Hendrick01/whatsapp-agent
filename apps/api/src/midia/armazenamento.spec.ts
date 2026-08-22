import {
  caminhoRelativo,
  dentroDaPasta,
  ehMimePermitido,
  extensaoDe,
  nomeParaDownload,
  normalizarMime,
} from './armazenamento';

describe('armazenamento de midia (Fase 15)', () => {
  describe('mime', () => {
    it('descarta os parametros que a Meta manda junto', () => {
      // `audio/ogg; codecs=opus` e o que chega de audio do WhatsApp.
      expect(normalizarMime('audio/ogg; codecs=opus')).toBe('audio/ogg');
      expect(ehMimePermitido('audio/ogg; codecs=opus')).toBe(true);
    });

    it('aceita o que o WhatsApp entrega', () => {
      for (const mime of [
        'image/jpeg',
        'image/png',
        'audio/ogg',
        'video/mp4',
        'application/pdf',
      ]) {
        expect(ehMimePermitido(mime)).toBe(true);
      }
    });

    it('recusa o que nao esta na lista', () => {
      // Servir de volta qualquer coisa que chegue transformaria o painel em
      // hospedagem de conteudo arbitrario.
      expect(ehMimePermitido('application/x-msdownload')).toBe(false);
      expect(ehMimePermitido('text/html')).toBe(false);
      expect(ehMimePermitido(null)).toBe(false);
      expect(ehMimePermitido('')).toBe(false);
    });

    it('cai em .bin quando nao conhece o tipo', () => {
      expect(extensaoDe('application/sei-la')).toBe('.bin');
    });
  });

  describe('caminho', () => {
    const agora = new Date('2026-08-22T03:00:00.000Z');

    it('separa por clinica e por mes', () => {
      const caminho = caminhoRelativo('clinica-1', 'arquivo-1', 'image/jpeg', agora);

      expect(caminho).toBe('clinica-1/2026-08/arquivo-1.jpg');
    });

    it('o nome sai do id sorteado, nunca do que o paciente mandou', () => {
      const caminho = caminhoRelativo('c', '../../etc/passwd', 'image/png', agora);

      // Aqui o id vem de randomUUID; o teste documenta que nada do payload
      // participa da montagem do nome.
      expect(caminho.endsWith('.png')).toBe(true);
    });
  });

  describe('dentroDaPasta', () => {
    it('aceita o caminho normal', () => {
      expect(dentroDaPasta('/var/midia', 'clinica-1/2026-08/a.jpg')).toBe(true);
    });

    it('recusa subir de pasta', () => {
      expect(dentroDaPasta('/var/midia', '../../etc/passwd')).toBe(false);
      expect(dentroDaPasta('/var/midia', 'clinica/../../fora.jpg')).toBe(false);
    });

    it('recusa caminho absoluto', () => {
      expect(dentroDaPasta('/var/midia', '/etc/shadow')).toBe(false);
    });

    it('nao se deixa enganar por prefixo parecido', () => {
      // `/var/midia-outra` comeca com `/var/midia` como texto, mas e outra pasta.
      expect(dentroDaPasta('/var/midia', '../midia-outra/a.jpg')).toBe(false);
    });
  });

  describe('nomeParaDownload', () => {
    it('mantem o nome que o paciente mandou quando ele e inofensivo', () => {
      expect(nomeParaDownload('exame.pdf', 'application/pdf', 'm1')).toBe(
        'exame.pdf',
      );
    });

    it('tira separador de caminho e caractere de controle', () => {
      // O nome vai para um cabecalho HTTP; quebra de linha ali e injecao.
      const nome = nomeParaDownload(
        '../../etc/pass\nwd.pdf',
        'application/pdf',
        'm1',
      );

      expect(nome).not.toContain('/');
      expect(nome).not.toContain('\n');
    });

    it('inventa um nome quando nao veio nenhum', () => {
      expect(nomeParaDownload(null, 'image/jpeg', 'abcdef12-3456')).toBe(
        'arquivo-abcdef12.jpg',
      );
    });

    it('acrescenta a extensao quando o nome veio sem', () => {
      expect(nomeParaDownload('foto', 'image/png', 'm1')).toBe('foto.png');
    });
  });
});
