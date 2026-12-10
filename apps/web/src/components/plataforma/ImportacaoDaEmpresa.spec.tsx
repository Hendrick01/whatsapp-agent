import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ImportacaoDaEmpresa as Importacao,
  ResumoDaImportacao,
} from '../../types';

vi.mock('../../lib/api', async () => {
  const real = await vi.importActual<typeof import('../../lib/api')>(
    '../../lib/api',
  );

  return {
    ...real,
    listarImportacoes: vi.fn(),
    importarPlanilhas: vi.fn(),
    desfazerImportacao: vi.fn(),
  };
});
vi.mock('../../lib/qr', () => ({ baixar: vi.fn() }));

const api = await import('../../lib/api');
const { baixar } = await import('../../lib/qr');
const { ImportacaoDaEmpresa, MODELOS } = await import('./ImportacaoDaEmpresa');

const resumo = (extra: Partial<ResumoDaImportacao> = {}): ResumoDaImportacao => ({
  origem: 'Kommo',
  clientes: {
    linhas: 4,
    novos: 2,
    completados: 1,
    semMudanca: 0,
    foraDoPrazo: 1,
    comErro: 1,
    comAviso: 0,
    soNoHistorico: 0,
  },
  historico: {
    linhas: 0,
    importadas: 0,
    jaImportadas: 0,
    foraDoPrazo: 0,
    comErro: 0,
  },
  etiquetasNovas: ['VIP'],
  colunasIgnoradas: { clientes: ['Saldo'], historico: [] },
  ocorrencias: [
    {
      planilha: 'clientes',
      linha: 5,
      tipo: 'erro',
      motivo: 'telefone "123" não parece um número de WhatsApp',
    },
  ],
  totalDeOcorrencias: 1,
  ...extra,
});

const importacao = (extra: Partial<Importacao> = {}): Importacao => ({
  id: 'i1',
  origem: 'Kommo',
  autorEmail: 'operador@plataforma.test',
  criadoEm: '2026-12-09T15:00:00.000Z',
  concluidaEm: '2026-12-09T15:00:05.000Z',
  desfeitaEm: null,
  resumo: resumo(),
  desfazer: { pode: true, motivo: null },
  ...extra,
});

const csv = (nome: string) =>
  new File(['Telefone;Nome\r\n11999998888;Ana\r\n'], nome, { type: 'text/csv' });

describe('ImportacaoDaEmpresa (Lote 10)', () => {
  beforeEach(() => {
    vi.mocked(api.listarImportacoes).mockReset().mockResolvedValue([]);
    vi.mocked(api.importarPlanilhas).mockReset();
    vi.mocked(api.desfazerImportacao).mockReset();
    vi.mocked(baixar).mockReset();
  });

  const mostrar = () =>
    render(
      <ImportacaoDaEmpresa
        empresa={{ id: 'empresa-1', nome: 'Padaria Boa Massa' }}
        aoFechar={vi.fn()}
      />,
    );

  it('simula primeiro e so grava quando confirmam', async () => {
    vi.mocked(api.importarPlanilhas)
      .mockResolvedValueOnce({ importacaoId: null, simulada: true, resumo: resumo() })
      .mockResolvedValueOnce({ importacaoId: 'i1', simulada: false, resumo: resumo() });
    mostrar();
    const simular = screen.getByRole('button', { name: 'Simular' });

    expect(simular).toBeDisabled();
    await userEvent.type(screen.getByLabelText('De qual plataforma'), 'Kommo');
    expect(simular).toBeDisabled();
    await userEvent.upload(screen.getByLabelText('Planilha de clientes'), csv('clientes.csv'));
    await userEvent.click(simular);

    const simulacao = await screen.findByLabelText('Simulação');
    expect(api.importarPlanilhas).toHaveBeenLastCalledWith('empresa-1', {
      origem: 'Kommo',
      gravar: false,
      clientes: expect.any(File),
    });
    expect(simulacao).toHaveTextContent('nada foi gravado ainda');
    expect(simulacao).toHaveTextContent('2 novos');
    expect(simulacao).toHaveTextContent('Etiquetas novas: VIP.');
    expect(simulacao).toHaveTextContent('Colunas ignoradas (clientes): Saldo.');
    expect(simulacao).toHaveTextContent('1 linha precisa de atenção');

    await userEvent.click(screen.getByRole('button', { name: 'Importar' }));

    expect(api.importarPlanilhas).toHaveBeenLastCalledWith(
      'empresa-1',
      expect.objectContaining({ gravar: true }),
    );
    expect(
      await screen.findByText(/Importação gravada: 2 clientes novos/),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Simulação')).not.toBeInTheDocument();
    expect(api.listarImportacoes).toHaveBeenCalledTimes(2);
  });

  it('mexer no que vai ser enviado pede outra simulacao', async () => {
    vi.mocked(api.importarPlanilhas).mockResolvedValue({
      importacaoId: null,
      simulada: true,
      resumo: resumo(),
    });
    mostrar();
    await userEvent.type(screen.getByLabelText('De qual plataforma'), 'Kommo');
    await userEvent.upload(screen.getByLabelText('Histórico de conversas'), csv('historico.csv'));
    await userEvent.click(screen.getByRole('button', { name: 'Simular' }));
    await screen.findByLabelText('Simulação');

    await userEvent.type(screen.getByLabelText('De qual plataforma'), ' CRM');

    expect(screen.queryByLabelText('Simulação')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Importar' })).not.toBeInTheDocument();
  });

  it('sem nada para gravar, nao oferece importar', async () => {
    vi.mocked(api.importarPlanilhas).mockResolvedValue({
      importacaoId: null,
      simulada: true,
      resumo: resumo({
        clientes: { ...resumo().clientes, novos: 0, completados: 0, semMudanca: 3 },
      }),
    });
    mostrar();
    await userEvent.type(screen.getByLabelText('De qual plataforma'), 'Kommo');
    await userEvent.upload(screen.getByLabelText('Planilha de clientes'), csv('clientes.csv'));
    await userEvent.click(screen.getByRole('button', { name: 'Simular' }));

    expect(await screen.findByText(/Nada para gravar/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Importar' })).not.toBeInTheDocument();
  });

  it('mostra o erro da API (planilha do Excel, por exemplo)', async () => {
    vi.mocked(api.importarPlanilhas).mockRejectedValue(
      new api.ApiError(400, 'A planilha de clientes está no formato do Excel.'),
    );
    mostrar();
    await userEvent.type(screen.getByLabelText('De qual plataforma'), 'Kommo');
    await userEvent.upload(screen.getByLabelText('Planilha de clientes'), csv('clientes.xlsx'));
    await userEvent.click(screen.getByRole('button', { name: 'Simular' }));

    expect(
      await screen.findByText('A planilha de clientes está no formato do Excel.'),
    ).toBeInTheDocument();
  });

  it('desfaz a mais recente depois de confirmar', async () => {
    vi.mocked(api.listarImportacoes)
      .mockResolvedValueOnce([
        importacao(),
        importacao({ id: 'i0', desfazer: null, desfeitaEm: '2026-12-08T10:00:00.000Z' }),
      ])
      .mockResolvedValueOnce([
        importacao({ desfazer: null, desfeitaEm: '2026-12-09T16:00:00.000Z' }),
      ]);
    vi.mocked(api.desfazerImportacao).mockResolvedValue({
      clientesRemovidos: 2,
      mensagensRemovidas: 30,
      clientesRevertidos: 1,
      clientesMantidos: 0,
      etiquetasRemovidas: 1,
    });
    mostrar();

    await userEvent.click(await screen.findByRole('button', { name: 'Desfazer' }));
    expect(screen.getByText(/Não dá para voltar atrás/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar' }));

    expect(api.desfazerImportacao).toHaveBeenCalledWith('empresa-1', 'i1');
    expect(
      await screen.findByText(
        'Importação desfeita: 2 clientes removidos e 30 mensagens do histórico; 1 cadastro que já existia voltou como era.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Desfazer' })).not.toBeInTheDocument();
  });

  it('quando nao da para desfazer, diz por que', async () => {
    vi.mocked(api.listarImportacoes).mockResolvedValue([
      importacao({
        desfazer: {
          pode: false,
          motivo: '1 cliente desta importação já conversou, agendou ou foi alterado por aqui',
        },
      }),
    ]);
    mostrar();

    expect(
      await screen.findByText(/1 cliente desta importação já conversou/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Desfazer' })).not.toBeInTheDocument();
  });

  it('baixa o modelo que o Excel abre direto', async () => {
    mostrar();
    await userEvent.click(screen.getByRole('button', { name: 'Planilha de clientes' }));

    const [blob, nome] = vi.mocked(baixar).mock.calls[0];
    const bytes = new Uint8Array(await (blob as Blob).arrayBuffer());
    // O BOM avisa o Excel de que e UTF-8; o text() o descartaria.
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(nome).toBe('modelo-clientes.csv');
    expect((await (blob as Blob).text()).split('\r\n')[0]).toBe(
      MODELOS.clientes.linhas[0],
    );
  });
});
