import { PrismaService } from '../prisma/prisma.service';
import { RecursosService } from './recursos.service';

describe('RecursosService (Lote 2)', () => {
  const clinica = { findUnique: jest.fn(), findMany: jest.fn() };
  const servico = new RecursosService({ clinica } as unknown as PrismaService);

  beforeEach(() => jest.resetAllMocks());

  it('le a chave da clinica com o padrao aplicado', async () => {
    clinica.findUnique.mockResolvedValue({ recursos: null });
    await expect(servico.ligado('c1', 'automacoes')).resolves.toBe(true);

    clinica.findUnique.mockResolvedValue({ recursos: { automacoes: false } });
    await expect(servico.ligado('c1', 'automacoes')).resolves.toBe(false);
  });

  it('lista so quem desligou: coluna nula conta como ligada', async () => {
    clinica.findMany.mockResolvedValue([
      { id: 'nunca-mexeu', recursos: null, ativa: true },
      { id: 'desligou', recursos: { automacoes: false }, ativa: true },
      { id: 'ligou', recursos: { automacoes: true }, ativa: true },
      // Desativada pela plataforma (Lote 8): fora, mesmo com o recurso ligado.
      { id: 'desativada', recursos: null, ativa: false },
    ]);

    await expect(servico.clinicasSem('automacoes')).resolves.toEqual([
      'desligou',
      'desativada',
    ]);
  });
  it('empresa lado a lado com outra plataforma fica fora das varreduras (Lote 10)', async () => {
    clinica.findMany.mockResolvedValue([
      { id: 'sozinha', recursos: null, ativa: true, ladoALadoDesde: null },
      {
        id: 'lado-a-lado',
        recursos: null,
        ativa: true,
        ladoALadoDesde: new Date('2026-12-01T12:00:00Z'),
      },
    ]);

    await expect(servico.clinicasSem('automacoes')).resolves.toEqual([
      'lado-a-lado',
    ]);
  });

  it('diz se a empresa esta lado a lado (Lote 10)', async () => {
    clinica.findUnique.mockResolvedValue({ ladoALadoDesde: new Date() });
    await expect(servico.ladoALado('c1')).resolves.toBe(true);

    clinica.findUnique.mockResolvedValue({ ladoALadoDesde: null });
    await expect(servico.ladoALado('c1')).resolves.toBe(false);
  });
});
