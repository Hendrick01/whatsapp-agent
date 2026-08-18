import { PapelUsuario, StatusConversa } from '@prisma/client';
import { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { NotificacoesService } from './notificacoes.service';

const CLINICA = 'clinica-1';

const ana: UsuarioAutenticado = {
  id: 'usuario-1',
  clinicaId: CLINICA,
  papel: PapelUsuario.ATENDENTE,
  email: 'ana@clinica.local',
};

describe('NotificacoesService (ETP13)', () => {
  const conversa = { count: jest.fn(), aggregate: jest.fn() };
  const escopado = { conversa };
  const prisma = { paraClinica: jest.fn(() => escopado) };

  let service: NotificacoesService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.paraClinica.mockReturnValue(escopado);
    conversa.count.mockResolvedValue(0);
    conversa.aggregate.mockResolvedValue({ _sum: { naoLidas: 0 } });

    service = new NotificacoesService(prisma as unknown as PrismaService);
  });

  it('conta a fila da clinica, o que e meu e o que esta sugerido para mim', async () => {
    conversa.count
      .mockResolvedValueOnce(4) // fila da clinica
      .mockResolvedValueOnce(1) // sugeridas para mim
      .mockResolvedValueOnce(3); // minhas em atendimento
    conversa.aggregate.mockResolvedValue({ _sum: { naoLidas: 2 } });

    const resumo = await service.resumo(ana);

    expect(resumo).toEqual({
      naFila: 4,
      sugeridasParaMim: 1,
      minhasConversas: 3,
      minhasNaoLidas: 2,
      pendentes: 6,
    });
  });

  it('escopa tudo pela clinica do token', async () => {
    await service.resumo(ana);

    expect(prisma.paraClinica).toHaveBeenCalledWith(CLINICA);
    expect(conversa.count).toHaveBeenCalledWith({
      where: { status: StatusConversa.AGUARDANDO },
    });
    expect(conversa.count).toHaveBeenCalledWith({
      where: {
        status: StatusConversa.AGUARDANDO,
        atendenteSugeridoId: ana.id,
      },
    });
  });

  it('trata soma nula como zero (atendente sem conversa assumida)', async () => {
    conversa.aggregate.mockResolvedValue({ _sum: { naoLidas: null } });
    conversa.count.mockResolvedValue(0);

    await expect(service.resumo(ana)).resolves.toMatchObject({
      minhasNaoLidas: 0,
      pendentes: 0,
    });
  });

  it('conversa minha ja respondida nao conta como pendente', async () => {
    conversa.count
      .mockResolvedValueOnce(0) // fila vazia
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(5); // cinco conversas minhas, todas respondidas
    conversa.aggregate.mockResolvedValue({ _sum: { naoLidas: 0 } });

    const resumo = await service.resumo(ana);

    expect(resumo.minhasConversas).toBe(5);
    expect(resumo.pendentes).toBe(0);
  });
});
