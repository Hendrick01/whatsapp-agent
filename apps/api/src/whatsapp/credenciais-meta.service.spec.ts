import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { CredenciaisMetaService } from './credenciais-meta.service';

describe('CredenciaisMetaService (Lote 8)', () => {
  const findUnique = jest.fn();
  const prisma = {
    paraManutencao: () => ({ clinica: { findUnique } }),
  } as unknown as PrismaService;
  const config = {
    getOrThrow: () => ({
      accessToken: 'token-da-plataforma',
      phoneNumberId: 'numero-do-env',
    }),
  } as unknown as ConfigService;
  const service = new CredenciaisMetaService(prisma, config);

  beforeEach(() => findUnique.mockReset());

  it('usa o numero e o token da propria empresa', async () => {
    findUnique.mockResolvedValue({
      metaPhoneNumberId: 'numero-da-b',
      metaAccessToken: 'token-da-b',
      ativa: true,
    });

    await expect(service.daEmpresa('empresa-b')).resolves.toEqual({
      accessToken: 'token-da-b',
      phoneNumberId: 'numero-da-b',
      ativa: true,
    });
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 'empresa-b' },
      select: { metaPhoneNumberId: true, metaAccessToken: true, ativa: true },
    });
  });

  it('sem token proprio, vale o da plataforma', async () => {
    findUnique.mockResolvedValue({
      metaPhoneNumberId: 'numero-da-a',
      metaAccessToken: null,
      ativa: false,
    });

    await expect(service.daEmpresa('empresa-a')).resolves.toEqual({
      accessToken: 'token-da-plataforma',
      phoneNumberId: 'numero-da-a',
      ativa: false,
    });
  });

  it('o numero nunca cai no do .env: sem numero proprio, fica nulo', async () => {
    findUnique.mockResolvedValue({
      metaPhoneNumberId: null,
      metaAccessToken: null,
      ativa: true,
    });

    await expect(service.daEmpresa('empresa-c')).resolves.toEqual({
      accessToken: 'token-da-plataforma',
      phoneNumberId: null,
      ativa: true,
    });
  });

  it('empresa que nao existe e erro, e nao as credenciais da plataforma', async () => {
    findUnique.mockResolvedValue(null);

    await expect(service.daEmpresa('sumiu')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
