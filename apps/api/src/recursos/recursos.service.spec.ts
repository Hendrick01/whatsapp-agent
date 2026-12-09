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
});
