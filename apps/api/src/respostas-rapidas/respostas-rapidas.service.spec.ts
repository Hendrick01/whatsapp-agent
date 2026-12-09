import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PapelUsuario, Prisma } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { RESPOSTAS_POR_CLINICA } from './atalho';
import { RespostasRapidasService } from './respostas-rapidas.service';

const CLINICA = '00000000-0000-4000-8000-000000000001';
const ID = '00000000-0000-4000-8000-0000000000aa';

const supervisor = {
  id: 'sup-1',
  clinicaId: CLINICA,
  papel: PapelUsuario.SUPERVISOR,
} as UsuarioAutenticado;

const linha = (parcial: Record<string, unknown> = {}) => ({
  id: ID,
  clinicaId: CLINICA,
  atalho: 'pix',
  texto: 'Chave pix: 12.345.678/0001-90',
  criadoEm: new Date(),
  atualizadoEm: new Date('2026-12-01T12:00:00Z'),
  ...parcial,
});

describe('RespostasRapidasService (Lote 2)', () => {
  const respostaRapida = {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    count: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  };
  const prisma = { paraClinica: jest.fn(() => ({ respostaRapida })) };
  const servico = new RespostasRapidasService(
    prisma as unknown as PrismaService,
  );

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.paraClinica.mockReturnValue({ respostaRapida });
    respostaRapida.count.mockResolvedValue(0);
    respostaRapida.findUnique.mockResolvedValue({ id: ID });
    respostaRapida.create.mockImplementation(async ({ data }) => linha(data));
    respostaRapida.update.mockImplementation(async ({ data }) => linha(data));
  });

  it('lista so da clinica de quem pede, em ordem de atalho', async () => {
    respostaRapida.findMany.mockResolvedValue([linha()]);

    const lista = await servico.listar(supervisor);

    expect(prisma.paraClinica).toHaveBeenCalledWith(CLINICA);
    expect(respostaRapida.findMany).toHaveBeenCalledWith({
      orderBy: { atalho: 'asc' },
    });
    expect(lista[0]).toEqual({
      id: ID,
      atalho: 'pix',
      texto: 'Chave pix: 12.345.678/0001-90',
      atualizadoEm: new Date('2026-12-01T12:00:00Z'),
    });
  });

  it('cria com o atalho normalizado e o texto aparado', async () => {
    await servico.criar(supervisor, {
      atalho: '/Endereço',
      texto: '  Rua das Flores, 100  ',
    });

    expect(respostaRapida.create).toHaveBeenCalledWith({
      data: {
        clinicaId: CLINICA,
        atalho: 'endereco',
        texto: 'Rua das Flores, 100',
      },
    });
  });

  it('recusa atalho torto e texto vazio sem gravar', async () => {
    await expect(
      servico.criar(supervisor, { atalho: 'bom dia', texto: 'Oi' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      servico.criar(supervisor, { atalho: 'oi', texto: '   ' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(respostaRapida.create).not.toHaveBeenCalled();
  });

  it('atalho repetido vira conflito com mensagem clara', async () => {
    respostaRapida.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'x',
      }),
    );

    await expect(
      servico.criar(supervisor, { atalho: 'pix', texto: 'Outra chave' }),
    ).rejects.toThrow(
      new ConflictException('Já existe uma resposta com o atalho /pix'),
    );
  });

  it('para de aceitar quando a clinica chega no teto', async () => {
    respostaRapida.count.mockResolvedValue(RESPOSTAS_POR_CLINICA);

    await expect(
      servico.criar(supervisor, { atalho: 'mais', texto: 'Uma a mais' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('atualiza so o que veio', async () => {
    await servico.atualizar(supervisor, ID, { texto: 'Novo texto' });

    expect(respostaRapida.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: { texto: 'Novo texto' },
    });
  });

  it('resposta de outra clinica (ou apagada) e nao encontrada', async () => {
    respostaRapida.findUnique.mockResolvedValue(null);

    await expect(
      servico.atualizar(supervisor, ID, { texto: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(servico.remover(supervisor, ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(respostaRapida.delete).not.toHaveBeenCalled();
  });

  it('remove', async () => {
    await servico.remover(supervisor, ID);

    expect(respostaRapida.delete).toHaveBeenCalledWith({ where: { id: ID } });
  });
});
