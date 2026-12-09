import { ConflictException, NotFoundException } from '@nestjs/common';
import { PapelUsuario, Prisma } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { problemaNoConhecimento } from './conhecimento';
import { ConhecimentosService } from './conhecimentos.service';
import { rascunhoDaCorrecao, semNomeDoCliente } from './correcao';

const CLINICA = 'clinica-1';
const SUGESTAO = '7f0c1a52-6a7e-4c38-9d0e-3b2f1f0e9a11';

const supervisora: UsuarioAutenticado = {
  id: 'usuario-1',
  clinicaId: CLINICA,
  email: 'bia@empresa.local',
  papel: PapelUsuario.SUPERVISOR,
};

describe('"Ensinar isso" (Lote 6)', () => {
  describe('rascunho sem dado do cliente', () => {
    it('tira o nome, com ou sem acento e em qualquer caixa', () => {
      expect(
        semNomeDoCliente(
          'Oi JOSÉ, tudo bem? Jose Antônio, o seu pedido está pronto.',
          'José Antônio da Silva',
        ),
      ).toBe(
        'Oi [nome do cliente], tudo bem? [nome do cliente], o seu pedido está pronto.',
      );
    });

    it('nao mexe em palavra que so contem o nome', () => {
      expect(semNomeDoCliente('Anamaria e Ana vieram.', 'Ana')).toBe(
        'Anamaria e [nome do cliente] vieram.',
      );
      expect(semNomeDoCliente('Bom dia!', null)).toBe('Bom dia!');
    });

    it('pergunta vira o titulo e a resposta da equipe vira o texto', () => {
      const rascunho = rascunhoDaCorrecao({
        pergunta: 'Vocês  parcelam no cartão?',
        resposta: 'Oi Carla! Parcelamos em até 3x sem juros.',
        nomeDoCliente: 'Carla Mendes',
      });

      expect(rascunho).toEqual({
        tipo: 'PERGUNTA',
        titulo: 'Vocês parcelam no cartão?',
        conteudo: 'Oi [nome do cliente]! Parcelamos em até 3x sem juros.',
        palavrasChave: [],
        avisos: [expect.stringMatching(/Tiramos dados do cliente/)],
      });
    });

    it('telefone e e-mail do cliente tambem saem', () => {
      const { conteudo, avisos } = rascunhoDaCorrecao({
        pergunta: 'Me manda o boleto?',
        resposta: 'Mandei para ana@gmail.com e no 11 98765-4321.',
        nomeDoCliente: null,
      });

      expect(conteudo).toBe('Mandei para [e-mail] e no [número].');
      expect(avisos).toHaveLength(1);
    });

    it('pergunta longa e encurtada; mensagem sem texto pede a pergunta', () => {
      expect(
        rascunhoDaCorrecao({
          pergunta: 'quero saber '.repeat(10),
          resposta: 'Claro.',
          nomeDoCliente: null,
        }),
      ).toMatchObject({
        titulo: expect.stringMatching(/…$/),
        avisos: [expect.stringMatching(/encurtada/)],
      });
      expect(
        rascunhoDaCorrecao({
          pergunta: null,
          resposta: 'Claro.',
          nomeDoCliente: null,
        }).avisos,
      ).toEqual([expect.stringMatching(/escreva a pergunta/)]);
    });

    it('a base nao aceita marca de dado do cliente', () => {
      expect(
        problemaNoConhecimento(
          {
            tipo: 'PERGUNTA',
            titulo: 'Parcelam?',
            conteudo: 'Oi [nome do cliente]! Em até 3x.',
          },
          true,
        ),
      ).toMatch(/marcas entre colchetes/);
    });
  });

  describe('ConhecimentosService', () => {
    const conhecimento = { count: jest.fn(), create: jest.fn() };
    const sugestaoDoAssistente = { findFirst: jest.fn() };
    const prisma = { paraClinica: jest.fn() };
    let service: ConhecimentosService;

    const respondida = {
      respostaDoAtendente: 'Oi Carla! Parcelamos em até 3x.',
      conhecimento: null,
      mensagem: { texto: 'Parcelam no cartão?' },
      conversa: { cliente: { nome: 'Carla Mendes' } },
    };

    beforeEach(() => {
      jest.resetAllMocks();
      prisma.paraClinica.mockReturnValue({
        conhecimento,
        sugestaoDoAssistente,
      });
      conhecimento.count.mockResolvedValue(0);
      conhecimento.create.mockImplementation(async ({ data }) => ({
        id: 'k1',
        ...data,
      }));
      sugestaoDoAssistente.findFirst.mockResolvedValue(respondida);
      service = new ConhecimentosService(prisma as unknown as PrismaService);
    });

    it('monta o rascunho da sugestao da empresa de quem pede, sem gravar', async () => {
      const rascunho = await service.rascunho(supervisora, SUGESTAO);

      expect(prisma.paraClinica).toHaveBeenCalledWith(CLINICA);
      expect(sugestaoDoAssistente.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: SUGESTAO } }),
      );
      expect(rascunho.conteudo).toBe(
        'Oi [nome do cliente]! Parcelamos em até 3x.',
      );
      expect(conhecimento.create).not.toHaveBeenCalled();
    });

    it('sem resposta da equipe, de outra empresa ou ja ensinada: recusa', async () => {
      sugestaoDoAssistente.findFirst.mockResolvedValueOnce({
        ...respondida,
        respostaDoAtendente: null,
      });
      await expect(service.rascunho(supervisora, SUGESTAO)).rejects.toThrow(
        /ainda não respondeu/,
      );

      sugestaoDoAssistente.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.rascunho(supervisora, SUGESTAO),
      ).rejects.toBeInstanceOf(NotFoundException);

      sugestaoDoAssistente.findFirst.mockResolvedValueOnce({
        ...respondida,
        conhecimento: { id: 'k0' },
      });
      await expect(
        service.rascunho(supervisora, SUGESTAO),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('salvar a correcao revisada guarda a origem e a sugestao', async () => {
      await service.criar(supervisora, {
        tipo: 'PERGUNTA',
        titulo: 'Parcelam no cartão?',
        conteudo: 'Parcelamos em até 3x sem juros.',
        sugestaoId: SUGESTAO,
      });

      expect(conhecimento.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            origem: 'CORRECAO',
            sugestaoId: SUGESTAO,
          }),
        }),
      );
    });

    it('duas pessoas ensinando a mesma correcao: a segunda recebe 409', async () => {
      conhecimento.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('unique', {
          code: 'P2002',
          clientVersion: 'teste',
        }),
      );

      await expect(
        service.criar(supervisora, {
          tipo: 'PERGUNTA',
          titulo: 'Parcelam no cartão?',
          conteudo: 'Em até 3x.',
          sugestaoId: SUGESTAO,
        }),
      ).rejects.toThrow(/já virou conhecimento/);
    });
  });
});
