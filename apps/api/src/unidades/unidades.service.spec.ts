import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PapelUsuario, Prisma } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { UNIDADES_POR_CLINICA } from './unidade';
import { UnidadesService } from './unidades.service';

const CLINICA = '00000000-0000-4000-8000-000000000001';
const ID = '00000000-0000-4000-8000-0000000000aa';

const admin = {
  id: 'admin-1',
  clinicaId: CLINICA,
  papel: PapelUsuario.ADMIN,
} as UsuarioAutenticado;

const linha = (parcial: Record<string, unknown> = {}) => ({
  id: ID,
  clinicaId: CLINICA,
  nome: 'Centro',
  codigo: 'centro',
  endereco: null,
  latitude: null,
  longitude: null,
  ativa: true,
  ordem: 0,
  criadoEm: new Date(),
  atualizadoEm: new Date(),
  ...parcial,
});

describe('UnidadesService (Lote 5)', () => {
  const unidade = {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    count: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  };
  const prisma = { paraClinica: jest.fn(() => ({ unidade })) };
  const servico = new UnidadesService(prisma as unknown as PrismaService);

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.paraClinica.mockReturnValue({ unidade });
    unidade.count.mockResolvedValue(0);
    unidade.findFirst.mockResolvedValue({ ordem: 1 });
    unidade.findUnique.mockResolvedValue(linha());
    unidade.create.mockImplementation(async ({ data }) => linha(data));
    unidade.update.mockImplementation(async ({ data }) => linha(data));
  });

  it('cria com nome aparado, codigo normalizado e no fim da ordem', async () => {
    const criada = await servico.criar(admin, {
      nome: '  Unidade   Zona Sul ',
      codigo: 'Zona Sul',
      endereco: ' Av. Santo Amaro, 100 ',
      latitude: -23.6,
      longitude: -46.7,
    });

    expect(prisma.paraClinica).toHaveBeenCalledWith(CLINICA);
    expect(unidade.create).toHaveBeenCalledWith({
      data: {
        clinicaId: CLINICA,
        nome: 'Unidade Zona Sul',
        codigo: 'zona-sul',
        endereco: 'Av. Santo Amaro, 100',
        latitude: -23.6,
        longitude: -46.7,
        ordem: 2,
      },
    });
    expect(criada).not.toHaveProperty('clinicaId');
  });

  it('recusa nome maior que o titulo da lista do WhatsApp', async () => {
    await expect(
      servico.criar(admin, { nome: 'x'.repeat(25), codigo: 'centro' }),
    ).rejects.toThrow(BadRequestException);
    expect(unidade.create).not.toHaveBeenCalled();
  });

  it('recusa latitude sem longitude', async () => {
    await expect(
      servico.criar(admin, { nome: 'Centro', codigo: 'centro', latitude: -23 }),
    ).rejects.toThrow(/juntas/);
  });

  it('a lista do WhatsApp limita as ativas', async () => {
    unidade.count.mockResolvedValue(UNIDADES_POR_CLINICA);

    await expect(
      servico.criar(admin, { nome: 'Nova', codigo: 'nova' }),
    ).rejects.toThrow(/no máximo/);
    await expect(
      servico.atualizar(admin, ID, { ativa: true }),
    ).resolves.toBeDefined(); // ja ativa: nao conta de novo

    unidade.findUnique.mockResolvedValue(linha({ ativa: false }));
    await expect(servico.atualizar(admin, ID, { ativa: true })).rejects.toThrow(
      /no máximo/,
    );
  });

  it('nome ou codigo repetido vira conflito legivel', async () => {
    unidade.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'x',
        meta: { target: ['clinica_id', 'codigo'] },
      }),
    );

    await expect(
      servico.criar(admin, { nome: 'Centro 2', codigo: 'centro' }),
    ).rejects.toThrow(
      new ConflictException('Já existe uma unidade com esse código'),
    );
  });

  it('atualiza so o que veio; longitude sozinha usa a latitude gravada', async () => {
    unidade.findUnique.mockResolvedValue(
      linha({ latitude: -23.5, longitude: -46.6 }),
    );

    await servico.atualizar(admin, ID, { longitude: -46.7, ativa: false });

    expect(unidade.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: { latitude: -23.5, longitude: -46.7, ativa: false },
    });
  });

  it('endereco vazio apaga; coordenadas nulas tiram do mapa', async () => {
    await servico.atualizar(admin, ID, {
      endereco: '  ',
      latitude: null,
      longitude: null,
    });

    expect(unidade.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: { endereco: null, latitude: null, longitude: null },
    });
  });

  it('unidade de outra clinica nao e encontrada', async () => {
    unidade.findUnique.mockResolvedValue(null);

    await expect(servico.atualizar(admin, ID, { nome: 'X' })).rejects.toThrow(
      NotFoundException,
    );
  });

  it('confere que as unidades de quem atende sao da clinica', async () => {
    unidade.count.mockResolvedValue(1);

    await expect(servico.conferirIds(CLINICA, [ID, ID])).resolves.toEqual([ID]);
    expect(unidade.count).toHaveBeenCalledWith({
      where: { id: { in: [ID] } },
    });

    unidade.count.mockResolvedValue(0);
    await expect(servico.conferirIds(CLINICA, [ID])).rejects.toThrow(
      BadRequestException,
    );
    await expect(servico.conferirIds(CLINICA, [])).resolves.toEqual([]);
  });

  it('o bot oferece so as ativas, na ordem', async () => {
    unidade.findMany.mockResolvedValue([linha()]);

    await servico.ativas(CLINICA);

    expect(unidade.findMany).toHaveBeenCalledWith({
      where: { ativa: true },
      orderBy: [{ ordem: 'asc' }, { nome: 'asc' }],
    });
  });
});
