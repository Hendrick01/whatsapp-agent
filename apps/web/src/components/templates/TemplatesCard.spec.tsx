import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TemplateDoPainel } from '../../types';
import { TemplatesCard } from './TemplatesCard';

vi.mock('../../lib/api', async () => {
  const real = await vi.importActual<typeof import('../../lib/api')>(
    '../../lib/api',
  );

  return {
    ...real,
    listarTemplates: vi.fn(),
    criarTemplate: vi.fn(),
    atualizarTemplate: vi.fn(),
    removerTemplate: vi.fn(),
  };
});

// Guarda o handler que a tela assina, para o teste disparar o evento do socket.
const assinados = new Map<string, () => void>();

vi.mock('../../contexts/RealtimeContext', () => ({
  useEventoRealtime: (evento: string, handler: () => void) => {
    assinados.set(evento, handler);
  },
}));

const api = await import('../../lib/api');

function template(parcial: Partial<TemplateDoPainel> = {}): TemplateDoPainel {
  return {
    id: 'template-1',
    nome: 'lembrete_consulta',
    metaTemplateName: null,
    categoria: 'UTILITY',
    status: 'PENDENTE',
    idioma: 'pt_BR',
    texto: 'Olá, {{1}}! Consulta amanhã, {{2}}, na {{3}}.',
    parametros: 3,
    usadoPorAutomacao: true,
    metaMotivo: null,
    avisoDeCategoria: null,
    metaAtualizadoEm: null,
    atualizadoEm: '2026-08-20T12:00:00.000Z',
    ...parcial,
  };
}

describe('TemplatesCard (ETP2/ETP14, Fase 14.5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.listarTemplates).mockResolvedValue([template()]);
    vi.mocked(api.atualizarTemplate).mockResolvedValue(template());
    vi.mocked(api.criarTemplate).mockResolvedValue(template());
  });

  it('avisa que a automação está parada esperando aprovação', async () => {
    // É o ponto todo da tela: antes da Fase 14.5 nada indicava que as
    // automações da ETP14 estavam inertes.
    render(<TemplatesCard />);

    expect(
      await screen.findByText(/1 automação está parada/),
    ).toBeInTheDocument();
  });

  it('não avisa quando tudo está aprovado', async () => {
    vi.mocked(api.listarTemplates).mockResolvedValue([
      template({ status: 'APROVADO' }),
    ]);

    render(<TemplatesCard />);

    await screen.findByText('lembrete_consulta');
    expect(screen.queryByText(/automação está parada/)).not.toBeInTheDocument();
  });

  it('mostra a quantidade de campos e a marca de automação', async () => {
    render(<TemplatesCard />);

    expect(await screen.findByText(/3 campo\(s\)/)).toBeInTheDocument();
    expect(screen.getByText('automação')).toBeInTheDocument();
  });

  it('marcar como aprovado é o que destrava a automação', async () => {
    render(<TemplatesCard />);

    await userEvent.selectOptions(
      await screen.findByLabelText(/Situação na Meta de lembrete_consulta/),
      'APROVADO',
    );

    await waitFor(() =>
      expect(api.atualizarTemplate).toHaveBeenCalledWith('template-1', {
        status: 'APROVADO',
      }),
    );
  });

  it('edita o texto e o nome registrado na Meta', async () => {
    render(<TemplatesCard />);

    await userEvent.click(await screen.findByRole('button', { name: 'Editar' }));
    await userEvent.type(screen.getByLabelText('Nome na Meta'), 'lembrete_v2');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() =>
      expect(api.atualizarTemplate).toHaveBeenCalledWith('template-1', {
        texto: 'Olá, {{1}}! Consulta amanhã, {{2}}, na {{3}}.',
        metaTemplateName: 'lembrete_v2',
      }),
    );
  });

  it('mostra a recusa do servidor quando o texto não bate com a automação', async () => {
    vi.mocked(api.atualizarTemplate).mockRejectedValue(
      new api.ApiError(
        400,
        'A automacao que usa "lembrete_consulta" manda 3 valor(es), mas o texto tem 2',
      ),
    );

    render(<TemplatesCard />);

    await userEvent.click(await screen.findByRole('button', { name: 'Editar' }));
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(await screen.findByText(/manda 3 valor/)).toBeInTheDocument();
  });

  it('template de automação não pode ser removido', async () => {
    render(<TemplatesCard />);

    await screen.findByText('lembrete_consulta');
    expect(
      screen.queryByRole('button', { name: 'Remover' }),
    ).not.toBeInTheDocument();
  });

  it('template livre pode ser removido', async () => {
    vi.mocked(api.listarTemplates).mockResolvedValue([
      template({ nome: 'reativacao', usadoPorAutomacao: false, parametros: 1 }),
    ]);

    render(<TemplatesCard />);

    await userEvent.click(await screen.findByRole('button', { name: 'Remover' }));

    expect(api.removerTemplate).toHaveBeenCalledWith('template-1');
  });

  it('mostra o motivo que a Meta deu pela rejeição', async () => {
    vi.mocked(api.listarTemplates).mockResolvedValue([
      template({
        status: 'REJEITADO',
        metaMotivo: 'Rejeitado pela Meta (INCORRECT_CATEGORY)',
      }),
    ]);

    render(<TemplatesCard />);

    expect(
      await screen.findByText('Rejeitado pela Meta (INCORRECT_CATEGORY)'),
    ).toBeInTheDocument();
  });

  it('avisa quando a utilidade tem cara de oferta (Lote 4)', async () => {
    vi.mocked(api.listarTemplates).mockResolvedValue([
      template({
        avisoDeCategoria:
          'O texto tem cara de oferta ("desconto"): a Meta pode classificar como marketing',
      }),
    ]);

    render(<TemplatesCard />);

    expect(
      await screen.findByText(/cara de oferta \("desconto"\)/),
    ).toBeInTheDocument();
  });

  it('recarrega sozinho quando a Meta muda um template', async () => {
    render(<TemplatesCard />);
    await screen.findByText('lembrete_consulta');

    vi.mocked(api.listarTemplates).mockResolvedValue([
      template({ status: 'PAUSADO', metaMotivo: 'Pausado pela Meta' }),
    ]);
    assinados.get('templates:meta')?.();

    expect(await screen.findByText('Pausado pela Meta')).toBeInTheDocument();
    expect(api.listarTemplates).toHaveBeenCalledTimes(2);
  });

  it('oferece DESATIVADO entre as situações', async () => {
    render(<TemplatesCard />);

    const seletor = await screen.findByLabelText(
      /Situação na Meta de lembrete_consulta/,
    );

    expect(
      Array.from((seletor as HTMLSelectElement).options).map((o) => o.value),
    ).toContain('DESATIVADO');
  });

  it('cria um template novo', async () => {
    render(<TemplatesCard />);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Novo template' }),
    );
    await userEvent.type(screen.getByLabelText('Nome interno'), 'reativacao');
    // `paste` e nao `type`: no userEvent, `{{` significa uma chave literal, e o
    // texto de template e feito de chaves duplas.
    await userEvent.click(screen.getByLabelText('Texto'));
    await userEvent.paste('Oi {{1}}, faz tempo!');
    await userEvent.click(screen.getByRole('button', { name: 'Criar' }));

    await waitFor(() =>
      expect(api.criarTemplate).toHaveBeenCalledWith({
        nome: 'reativacao',
        texto: 'Oi {{1}}, faz tempo!',
        categoria: 'UTILITY',
      }),
    );
  });
});
