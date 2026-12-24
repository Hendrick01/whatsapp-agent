import { PapelUsuario } from '@prisma/client';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';
import { UnidadesService } from '../unidades/unidades.service';
import { RealtimeGateway } from './realtime.gateway';

const CLINICA = 'c1';

describe('RealtimeGateway: salas por unidade (Lote 5)', () => {
  const emit = jest.fn();
  const server = {
    to: jest.fn(() => ({ emit })),
    in: jest.fn(),
  };
  const tokens = { verificarAccessToken: jest.fn() };
  const unidades = {
    unidadesDe: jest.fn(),
    unidadeDaConversa: jest.fn(),
  };
  const usuarioNoBanco = { findUnique: jest.fn() };

  let gateway: RealtimeGateway;

  /** Deixa as promessas encadeadas da fila de emissao andarem. */
  const esvaziar = () => new Promise((resolver) => setImmediate(resolver));

  beforeEach(() => {
    jest.resetAllMocks();
    server.to.mockReturnValue({ emit });
    unidades.unidadesDe.mockResolvedValue([]);
    unidades.unidadeDaConversa.mockResolvedValue(null);
    usuarioNoBanco.findUnique.mockResolvedValue({ ativo: true });
    gateway = new RealtimeGateway(
      tokens as unknown as TokenService,
      unidades as unknown as UnidadesService,
      { usuario: usuarioNoBanco } as unknown as PrismaService,
    );
    (gateway as unknown as { server: typeof server }).server = server;
  });

  function socket() {
    return {
      id: 's1',
      handshake: { auth: { token: 't' }, headers: {} },
      data: {},
      join: jest.fn(),
      emit: jest.fn(),
      disconnect: jest.fn(),
    };
  }

  it('quem ve todas entra na sala de todas; quem tem unidade, nas dela', async () => {
    const usuario = {
      id: 'u1',
      clinicaId: CLINICA,
      papel: PapelUsuario.ATENDENTE,
      email: 'a@x',
    };
    tokens.verificarAccessToken.mockResolvedValue(usuario);

    const livre = socket();
    await gateway.handleConnection(livre as never);
    expect(livre.join).toHaveBeenCalledWith([
      'clinica:c1',
      'usuario:u1',
      'clinica:c1:todas',
    ]);

    unidades.unidadesDe.mockResolvedValue(['sul', 'norte']);
    const restrito = socket();
    await gateway.handleConnection(restrito as never);
    expect(restrito.join).toHaveBeenCalledWith([
      'clinica:c1',
      'usuario:u1',
      'clinica:c1:unidade:sul',
      'clinica:c1:unidade:norte',
    ]);
  });

  it('evento sem conversa vai para a clinica inteira, na hora', () => {
    gateway.broadcastParaClinica(CLINICA, 'templates:meta', { nome: 'x' });

    expect(server.to).toHaveBeenCalledWith('clinica:c1');
    expect(emit).toHaveBeenCalledWith('templates:meta', { nome: 'x' });
    expect(unidades.unidadeDaConversa).not.toHaveBeenCalled();
  });

  it('evento de conversa com unidade vai so para ela e para quem ve todas', async () => {
    unidades.unidadeDaConversa.mockResolvedValue('sul');

    gateway.broadcastParaClinica(CLINICA, 'atendimento:mensagem', {
      conversaId: 'conv-1',
      texto: 'Oi',
    });
    await esvaziar();

    expect(unidades.unidadeDaConversa).toHaveBeenCalledWith(CLINICA, 'conv-1');
    expect(server.to).toHaveBeenCalledWith([
      'clinica:c1:todas',
      'clinica:c1:unidade:sul',
    ]);
    expect(emit).toHaveBeenCalledWith('atendimento:mensagem', {
      conversaId: 'conv-1',
      texto: 'Oi',
    });
  });

  it('conversa sem unidade vai para a clinica inteira', async () => {
    gateway.broadcastParaClinica(CLINICA, 'conversa:lida', {
      conversaId: 'conv-1',
    });
    await esvaziar();

    expect(server.to).toHaveBeenCalledWith('clinica:c1');
  });

  it('evento cru do webhook so vai para quem ve todas', () => {
    gateway.broadcastParaClinica(CLINICA, 'whatsapp:mensagem-recebida', {
      texto: 'Oi',
    });

    expect(server.to).toHaveBeenCalledWith('clinica:c1:todas');
  });

  it('a ordem de emissao se mantem mesmo com consultas de tempos diferentes', async () => {
    let liberarPrimeira!: (valor: string) => void;
    unidades.unidadeDaConversa
      .mockImplementationOnce(
        () => new Promise((resolver) => (liberarPrimeira = resolver)),
      )
      .mockResolvedValueOnce('sul');

    gateway.broadcastParaClinica(CLINICA, 'primeiro', { conversaId: 'a' });
    gateway.broadcastParaClinica(CLINICA, 'segundo', { conversaId: 'b' });
    await esvaziar();
    expect(emit).not.toHaveBeenCalled();

    liberarPrimeira('sul');
    await esvaziar();
    await esvaziar();

    expect(emit.mock.calls.map(([evento]) => evento)).toEqual([
      'primeiro',
      'segundo',
    ]);
  });

  it('se a consulta da unidade falha, ninguem recebe', async () => {
    unidades.unidadeDaConversa.mockRejectedValue(new Error('banco fora'));

    gateway.broadcastParaClinica(CLINICA, 'atendimento:mensagem', {
      conversaId: 'conv-1',
    });
    await esvaziar();

    expect(emit).not.toHaveBeenCalled();
  });

  it('conta desativada nao conecta, mesmo com token ainda valido (Lote 16)', async () => {
    tokens.verificarAccessToken.mockResolvedValue({
      id: 'u1',
      clinicaId: CLINICA,
      papel: PapelUsuario.ATENDENTE,
      email: 'a@x',
    });
    usuarioNoBanco.findUnique.mockResolvedValue({ ativo: false });

    const cliente = socket();
    await gateway.handleConnection(cliente as never);

    expect(cliente.join).not.toHaveBeenCalled();
    expect(cliente.emit).toHaveBeenCalledWith('system:unauthorized', {
      motivo: 'conta desativada',
    });
    expect(cliente.disconnect).toHaveBeenCalledWith(true);
  });

  it.each(['deveTrocarSenha', 'precisa2fa'])(
    'sessao restrita por %s nao recebe os eventos da empresa (Lote 17)',
    async (pendencia) => {
      tokens.verificarAccessToken.mockResolvedValue({
        id: 'u1',
        clinicaId: CLINICA,
        papel: PapelUsuario.ADMIN,
        email: 'a@x',
        [pendencia]: true,
      });
      usuarioNoBanco.findUnique.mockResolvedValue({ ativo: true });

      const cliente = socket();
      await gateway.handleConnection(cliente as never);

      expect(cliente.join).not.toHaveBeenCalled();
      expect(cliente.emit).toHaveBeenCalledWith('system:unauthorized', {
        motivo: 'sessão restrita',
      });
      expect(cliente.disconnect).toHaveBeenCalledWith(true);
    },
  );

  it('encerra as conexoes abertas de uma pessoa, avisando antes (Lote 16)', () => {
    const passos: string[] = [];
    server.in.mockReturnValue({
      emit: jest.fn((evento: string) => passos.push(evento)),
      disconnectSockets: jest.fn((tudo: boolean) => passos.push(`fecha ${tudo}`)),
    });

    gateway.encerrarConexoes('u1', 'conta desativada');

    expect(server.in).toHaveBeenCalledWith('usuario:u1');
    expect(passos).toEqual(['system:unauthorized', 'fecha true']);
  });

  it('troca as salas de unidade das conexoes abertas de quem foi editado', async () => {
    const aberto = {
      rooms: new Set(['s9', 'clinica:c1', 'usuario:u1', 'clinica:c1:todas']),
      leave: jest.fn(),
      join: jest.fn(),
    };
    server.in.mockReturnValue({
      fetchSockets: jest.fn().mockResolvedValue([aberto]),
    });
    unidades.unidadesDe.mockResolvedValue(['sul']);

    await gateway.atualizarSalasDoUsuario({
      id: 'u1',
      clinicaId: CLINICA,
      papel: PapelUsuario.ATENDENTE,
    });

    expect(server.in).toHaveBeenCalledWith('usuario:u1');
    expect(aberto.leave).toHaveBeenCalledTimes(1);
    expect(aberto.leave).toHaveBeenCalledWith('clinica:c1:todas');
    expect(aberto.join).toHaveBeenCalledWith(['clinica:c1:unidade:sul']);
  });
});
