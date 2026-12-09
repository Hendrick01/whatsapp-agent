import { BadRequestException } from '@nestjs/common';
import { toString as qrEmSvg } from 'qrcode';
import { MetaApiClient } from '../whatsapp/meta-api.client';
import { linkDoNumero, problemaNoLink } from './divulgacao';
import { DivulgacaoService } from './divulgacao.service';

describe('divulgacao (Lote 3)', () => {
  describe('linkDoNumero', () => {
    it('so digitos, e a mensagem codificada', () => {
      expect(
        linkDoNumero('+55 (11) 98765-4321', 'Olá! Vi o QR da recepção'),
      ).toBe(
        'https://wa.me/5511987654321?text=Ol%C3%A1!%20Vi%20o%20QR%20da%20recep%C3%A7%C3%A3o',
      );
    });

    it('sem mensagem, link limpo', () => {
      expect(linkDoNumero('5511987654321', '  ')).toBe(
        'https://wa.me/5511987654321',
      );
    });
  });

  describe('problemaNoLink', () => {
    it.each([
      'https://wa.me/5511987654321',
      'https://wa.me/551187654321?text=Ol%C3%A1',
      'https://whatsapp.com/channel/0029VaABCDEFGHIJ1234567',
      'https://www.whatsapp.com/channel/0029VaABCDEFGHIJ1234567',
    ])('%s vira QR', (url) => {
      expect(problemaNoLink(url)).toBeNull();
    });

    it.each([
      ['https://exemplo.com/promo', /link do número/],
      ['http://wa.me/5511987654321', /link do número/],
      ['https://wa.me/123', /link do número/],
      [`https://wa.me/5511987654321?text=${'a'.repeat(201)}`, /200 caracteres/],
      ['https://wa.me/5511987654321?text=%E0%A4%A', /mal codificada/],
    ])('%s nao vira', (url, motivo) => {
      expect(problemaNoLink(url)).toMatch(motivo);
    });
  });

  describe('DivulgacaoService', () => {
    const meta = { numeroRegistrado: jest.fn() };
    const service = new DivulgacaoService(meta as unknown as MetaApiClient);

    beforeEach(() => jest.resetAllMocks());

    it('QR em SVG, com o link pedido', async () => {
      const { svg, url } = await service.qr('https://wa.me/5511987654321');

      expect(url).toBe('https://wa.me/5511987654321');
      expect(svg).toMatch(/^<svg [^>]*viewBox="0 0 \d+ \d+"/);
      expect(svg).toContain('stroke="#000000"');
    });

    it('correcao de erro alta: o mesmo link pede mais modulos que no nivel baixo', async () => {
      const url = 'https://wa.me/5511987654321';
      const lado = (svg: string) => Number(/viewBox="0 0 (\d+)/.exec(svg)?.[1]);

      const alto = lado((await service.qr(url)).svg);
      const baixo = lado(
        await qrEmSvg(url, {
          type: 'svg',
          errorCorrectionLevel: 'L',
          margin: 2,
        }),
      );

      expect(alto).toBeGreaterThan(baixo);
    });

    it('link fora da lista e 400', async () => {
      await expect(service.qr('https://exemplo.com')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('numero registrado vem da Meta', async () => {
      meta.numeroRegistrado.mockResolvedValue('5511987654321');

      await expect(service.dados('clinica-1')).resolves.toEqual({
        numero: '5511987654321',
        aviso: null,
      });
    });

    it('sem token ou com a Meta fora, pede o numero com aviso', async () => {
      meta.numeroRegistrado.mockResolvedValue(null);
      await expect(service.dados('clinica-1')).resolves.toEqual({
        numero: null,
        aviso: expect.stringContaining('Sem o WhatsApp da empresa'),
      });

      meta.numeroRegistrado.mockRejectedValue(new Error('504'));
      await expect(service.dados('clinica-1')).resolves.toEqual({
        numero: null,
        aviso: expect.stringContaining('não respondeu'),
      });
    });
  });
});
