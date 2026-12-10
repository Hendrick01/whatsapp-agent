import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AcessoDeManutencao, LogDeAuditoria, SituacaoLgpd } from '../../types';
import { Lgpd } from './Lgpd';

vi.mock('../../lib/api', async () => {
  const real = await vi.importActual<typeof import('../../lib/api')>(
    '../../lib/api',
  );

  return {
    ...real,
    situacaoLgpd: vi.fn(),
    listarAcessosDeManutencao: vi.fn(),
    listarAuditoria: vi.fn(),
    executarRetencao: vi.fn(),
    concederManutencao: vi.fn(),
    encerrarManutencao: vi.fn(),
  };
});

// A secao de pedidos do titular tem o proprio teste (Lote 11).
vi.mock('./PedidosDoTitular', () => ({ PedidosDoTitular: () => null }));

const api = await import('../../lib/api');

const situacao: SituacaoLgpd = {
  total: 120,
  anonimizados: 8,
  semConsentimento: 15,
  recusaram: 2,
  prazos: { leadMeses: 24, pacienteMeses: 60, recusaDias: 30 },
};

const acesso: AcessoDeManutencao = {
  id: 'acesso-1',
  motivo: 'Investigar falha no envio',
  email: 'manutencao-abcd1234@suporte.local',
  concedidoPor: 'admin@clinica.local',
  criadoEm: '2026-08-19T12:00:00.000Z',
  expiraEm: '2026-08-19T16:00:00.000Z',
  encerradoEm: null,
  ativo: true,
  requisicoes: 12,
};

const log: LogDeAuditoria = {
  id: 'log-1',
  usuarioEmail: 'ana@clinica.local',
  usuarioPapel: 'ATENDENTE',
  acao: 'POST /api/conversas/:id/mensagens',
  recurso: 'conversas',
  recursoId: 'conversa-1',
  statusHttp: 201,
  manutencao: false,
  detalhes: { campos: ['texto'] },
  ip: '10.0.0.1',
  criadoEm: '2026-08-19T12:30:00.000Z',
};

describe('Lgpd (ETP15)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.situacaoLgpd).mockResolvedValue(situacao);
    vi.mocked(api.listarAcessosDeManutencao).mockResolvedValue([acesso]);
    vi.mocked(api.listarAuditoria).mockResolvedValue([log]);
  });

  it('mostra os prazos da politica e os numeros da base', async () => {
    render(<Lgpd />);

    expect(await screen.findByText(/24 meses/)).toBeInTheDocument();
    expect(screen.getByText(/60 meses/)).toBeInTheDocument();
    expect(screen.getByText('120')).toBeInTheDocument();
    expect(screen.getByText(/sem consentimento registrado/)).toBeInTheDocument();
  });

  it('executa a varredura e conta o resultado', async () => {
    vi.mocked(api.executarRetencao).mockResolvedValue({
      anonimizados: { RETENCAO_LEAD: 3, CONSENTIMENTO_RECUSADO: 1 },
      acessosEncerrados: 2,
    });

    render(<Lgpd />);
    await userEvent.click(
      await screen.findByRole('button', { name: /Executar varredura/ }),
    );

    expect(
      await screen.findByText(/4 cadastro\(s\) anonimizado\(s\)/),
    ).toBeInTheDocument();
  });

  it('so concede manutencao com motivo escrito', async () => {
    render(<Lgpd />);

    const botao = await screen.findByRole('button', { name: 'Conceder acesso' });
    expect(botao).toBeDisabled();

    await userEvent.type(screen.getByLabelText('Motivo'), 'Investigar falha');
    expect(botao).toBeEnabled();
  });

  it('mostra a senha da concessao uma unica vez', async () => {
    vi.mocked(api.concederManutencao).mockResolvedValue({
      id: 'acesso-2',
      email: 'manutencao-99@suporte.local',
      senha: 'senha-descartavel',
      expiraEm: '2026-08-19T20:00:00.000Z',
    });

    render(<Lgpd />);
    await userEvent.type(
      await screen.findByLabelText('Motivo'),
      'Investigar falha',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Conceder acesso' }));

    expect(await screen.findByText('senha-descartavel')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Já anotei' }));
    await waitFor(() =>
      expect(screen.queryByText('senha-descartavel')).not.toBeInTheDocument(),
    );
  });

  it('lista o acesso aberto com quantas requisicoes ele fez', async () => {
    render(<Lgpd />);

    expect(await screen.findByText('Investigar falha no envio')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Encerrar' })).toBeInTheDocument();
  });

  it('encerra um acesso antes do prazo', async () => {
    render(<Lgpd />);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Encerrar' }),
    );

    expect(api.encerrarManutencao).toHaveBeenCalledWith('acesso-1');
  });

  it('mostra a trilha com o campo tocado, mas nunca o valor', async () => {
    render(<Lgpd />);

    expect(await screen.findByText('ana@clinica.local')).toBeInTheDocument();
    expect(
      screen.getByText('POST /api/conversas/:id/mensagens'),
    ).toBeInTheDocument();
    expect(screen.getByText('(texto)')).toBeInTheDocument();
  });

  it('filtra a trilha por acessos de manutencao', async () => {
    render(<Lgpd />);

    await userEvent.click(
      await screen.findByLabelText(/Somente acessos de manutenção/),
    );

    await waitFor(() =>
      expect(api.listarAuditoria).toHaveBeenLastCalledWith({
        apenasManutencao: true,
        limite: 50,
      }),
    );
  });
});
