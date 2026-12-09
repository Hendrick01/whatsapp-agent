import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PapelUsuario } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { CONHECIMENTOS_POR_EMPRESA } from './conhecimento';
import { ConhecimentosService } from './conhecimentos.service';

const CLINICA = 'clinica-1';

const supervisora: UsuarioAutenticado = {
  id: 'usuario-1',
  clinicaId: CLINICA,
  email: 'bia@empresa.local',
  papel: PapelUsuario.SUPERVISOR,
};

describe('ConhecimentosService (Lote 6)', () => {
  const conhecimento = {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    count: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    deleteMany: jest.fn(),
  };
  const prisma = { paraClinica: jest.fn(() => ({ conhecimento })) };
  let service: ConhecimentosService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.paraClinica.mockReturnValue({ conhecimento });
    conhecimento.count.mockResolvedValue(0);
    conhecimento.create.mockImplementation(async ({ data }) => ({
      id: 'c1',
      ...data,
    }));
    conhecimento.update.mockImplementation(async ({ data }) => ({
      id: 'c1',
      ...data,
    }));
    service = new ConhecimentosService(prisma as unknown as PrismaService);
  });

  it('cria na empresa de quem pede, com texto aparado e palavras limpas', async () => {
    await service.criar(supervisora, {
      tipo: 'POLITICA',
      titulo: '  Troca e devolução ',
      conteudo: ' Troca em até 30 dias. ',
      palavrasChave: ['Devolução', 'devolucao', 'TROCAR'],
    });

    expect(prisma.paraClinica).toHaveBeenCalledWith(CLINICA);
    expect(conhecimento.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          clinicaId: CLINICA,
          tipo: 'POLITICA',
          titulo: 'Troca e devolução',
          conteudo: 'Troca em até 30 dias.',
          palavrasChave: ['devolucao', 'trocar'],
          ativo: true,
          respondeSozinha: false,
          origem: 'MANUAL',
          sugestaoId: null,
        },
      }),
    );
  });

  it('recusa o que nao passa na validacao, sem gravar', async () => {
    await expect(
      service.criar(supervisora, { tipo: 'PRODUTO', titulo: 'Pão' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(conhecimento.create).not.toHaveBeenCalled();
  });

  it('para no limite por empresa', async () => {
    conhecimento.count.mockResolvedValue(CONHECIMENTOS_POR_EMPRESA);

    await expect(
      service.criar(supervisora, {
        tipo: 'PRODUTO',
        titulo: 'Pão',
        conteudo: 'R$ 12',
      }),
    ).rejects.toThrow(/Limite de 500/);
  });

  it('edita so o que veio', async () => {
    conhecimento.findFirst.mockResolvedValue({
      conteudo: 'Troca em até 30 dias.',
      respondeSozinha: false,
    });

    await service.atualizar(supervisora, 'c1', { ativo: false });

    expect(conhecimento.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'c1' }, data: { ativo: false } }),
    );
  });

  it('liberar para sair sozinho exige texto curto (Lote 6)', async () => {
    await expect(
      service.criar(supervisora, {
        tipo: 'PRODUTO',
        titulo: 'Catálogo',
        conteudo: 'x'.repeat(601),
        respondeSozinha: true,
      }),
    ).rejects.toThrow(/até 600 caracteres/);

    // Liberar um item que já tem texto longo, sem mexer no texto.
    conhecimento.findFirst.mockResolvedValue({
      conteudo: 'x'.repeat(601),
      respondeSozinha: false,
    });
    await expect(
      service.atualizar(supervisora, 'c1', { respondeSozinha: true }),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Texto longo num item que não sai sozinho continua valendo.
    await service.atualizar(supervisora, 'c1', { conteudo: 'y'.repeat(900) });
    expect(conhecimento.update).toHaveBeenCalledTimes(1);

    await service.criar(supervisora, {
      tipo: 'POLITICA',
      titulo: 'Pix',
      conteudo: 'Chave pix: CNPJ.',
      respondeSozinha: true,
    });
    expect(conhecimento.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ respondeSozinha: true }),
      }),
    );
  });

  it('item de outra empresa da 404, na edicao e na exclusao', async () => {
    conhecimento.findFirst.mockResolvedValue(null);
    conhecimento.deleteMany.mockResolvedValue({ count: 0 });

    await expect(
      service.atualizar(supervisora, 'c9', { titulo: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.apagar(supervisora, 'c9')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(conhecimento.update).not.toHaveBeenCalled();
  });

  it('para o modelo, so os ativos', async () => {
    conhecimento.findMany.mockResolvedValue([]);

    await service.ativos(CLINICA);

    expect(conhecimento.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { ativo: true } }),
    );
  });
});
