import { LoggerMascarado } from './logger-mascarado';
import { mascararDadosDoLog, mascararTelefone } from './mascarar';

describe('telefone fora dos logs (Lote 4)', () => {
  it('mantem DDI, DDD e os dois ultimos digitos', () => {
    expect(mascararTelefone('5511987654321')).toBe('5511*******21');
    expect(mascararTelefone('+55 11 8765-4321')).toBe('5511******21');
  });

  it('numero curto some inteiro', () => {
    expect(mascararTelefone('1234567')).toBe('*******');
  });

  it('mascara todo numero com cara de telefone numa linha de log', () => {
    expect(
      mascararDadosDoLog(
        'Lead novo 5511987654321: conversa c1; envio {"to":"+5521998765432"}',
      ),
    ).toBe(
      'Lead novo 5511*******21: conversa c1; envio {"to":"+5521*******32"}',
    );
  });

  it('nao mexe em id, hora, numero curto nem digito dentro de palavra', () => {
    const linha =
      'conversa 3f1c2a9e-1b2c-4d5e-8f90-123456789abc, 3 tentativas, 2026-12-09T10:00:00Z, wamid.HBgN5511987654321FQIAERgS, evento_12345678901';

    expect(mascararDadosDoLog(linha)).toBe(linha);
  });

  describe('LoggerMascarado', () => {
    let saida: jest.SpyInstance;
    let erro: jest.SpyInstance;

    beforeEach(() => {
      saida = jest.spyOn(process.stdout, 'write').mockReturnValue(true);
      erro = jest.spyOn(process.stderr, 'write').mockReturnValue(true);
    });

    afterEach(() => {
      saida.mockRestore();
      erro.mockRestore();
    });

    const escrito = (espia: jest.SpyInstance): string =>
      espia.mock.calls.map(([texto]) => String(texto)).join('');

    it('vale para log, warn e error, com o contexto preservado', () => {
      const logger = new LoggerMascarado();

      logger.log('Mensagem de 5511987654321 registrada', 'WhatsappProcessor');
      logger.warn('Envio para 5511987654321 falhou', 'EnvioService');
      logger.error(
        'Falha com 5511987654321',
        'Error: 5511987654321 fora da lista\n    at x',
        'MetaApiClient',
      );

      const tudo = escrito(saida) + escrito(erro);
      expect(tudo).not.toContain('5511987654321');
      expect(tudo).toContain('5511*******21');
      expect(tudo).toContain('WhatsappProcessor');
      expect(tudo).toContain('MetaApiClient');
    });

    it('objeto passa como veio', () => {
      new LoggerMascarado().log({ total: 3 }, 'Teste');

      expect(escrito(saida)).toMatch(/total\W+3/);
    });
  });
});
