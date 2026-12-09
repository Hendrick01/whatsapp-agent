import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TemplateDoPainel } from '../../types';
import { EnviarTemplate, previa } from './EnviarTemplate';

vi.mock('../../lib/api', async () => {
  const real = await vi.importActual<typeof import('../../lib/api')>(
    '../../lib/api',
  );

  return {
    ...real,
    listarTemplates: vi.fn(),
    enviarTemplateNaConversa: vi.fn(),
  };
});

const api = await import('../../lib/api');

function template(parcial: Partial<TemplateDoPainel> = {}): TemplateDoPainel {
  return {
    id: 'template-1',
    nome: 'lembrete_consulta',
    metaTemplateName: null,
    categoria: 'UTILITY',
    status: 'APROVADO',
    idioma: 'pt_BR',
    texto: 'Olá, {{1}}! Consulta amanhã, {{2}}.',
    parametros: 2,
    usadoPorAutomacao: true,
    metaMotivo: null,
    avisoDeCategoria: null,
    metaAtualizadoEm: null,
    atualizadoEm: '2026-08-20T12:00:00.000Z',
    ...parcial,
  };
}

describe('previa', () => {
  it('mostra o que já foi preenchido e mantém o resto visível', () => {
    expect(previa('Oi {{1}}, dia {{2}}', ['Marina'])).toBe('Oi Marina, dia {{2}}');
    expect(previa('Oi {{1}}', ['  '])).toBe('Oi {{1}}');
  });
});

describe('EnviarTemplate (ETP2, Fase 14.5)', () => {
  const aoEnviar = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.listarTemplates).mockResolvedValue([template()]);
    vi.mocked(api.enviarTemplateNaConversa).mockResolvedValue({
      mensagemId: 'm1',
      waMessageId: 'wamid.X',
      texto: 'Olá, Marina! Consulta amanhã, terça.',
    });
  });

  const montar = (habilitado = true) =>
    render(
      <EnviarTemplate
        conversaId="conversa-1"
        habilitado={habilitado}
        aoEnviar={aoEnviar}
      />,
    );

  it('só oferece template aprovado', async () => {
    vi.mocked(api.listarTemplates).mockResolvedValue([
      template(),
      template({ id: 'template-2', nome: 'pendente', status: 'PENDENTE' }),
    ]);

    montar();

    expect(await screen.findByRole('option', { name: 'lembrete_consulta' }));
    expect(screen.queryByRole('option', { name: 'pendente' })).not.toBeInTheDocument();
  });

  it('sem template aprovado, explica por que não dá para responder', async () => {
    vi.mocked(api.listarTemplates).mockResolvedValue([]);

    montar();

    expect(
      await screen.findByText(/Nenhum template aprovado na Meta ainda/),
    ).toBeInTheDocument();
  });

  it('abre um campo por placeholder do template escolhido', async () => {
    montar();

    await userEvent.selectOptions(
      await screen.findByLabelText('Responder com template'),
      'template-1',
    );

    expect(screen.getByLabelText('Campo 1')).toBeInTheDocument();
    expect(screen.getByLabelText('Campo 2')).toBeInTheDocument();
    expect(screen.queryByLabelText('Campo 3')).not.toBeInTheDocument();
  });

  it('mostra a prévia do texto final, que é o que o paciente vai receber', async () => {
    montar();

    await userEvent.selectOptions(
      await screen.findByLabelText('Responder com template'),
      'template-1',
    );
    await userEvent.type(screen.getByLabelText('Campo 1'), 'Marina');
    await userEvent.type(screen.getByLabelText('Campo 2'), 'terça');

    expect(
      screen.getByText('Olá, Marina! Consulta amanhã, terça.'),
    ).toBeInTheDocument();
  });

  it('não deixa enviar com campo em branco: template é mensagem paga', async () => {
    montar();

    await userEvent.selectOptions(
      await screen.findByLabelText('Responder com template'),
      'template-1',
    );

    const botao = screen.getByRole('button', { name: 'Enviar template' });
    expect(botao).toBeDisabled();

    await userEvent.type(screen.getByLabelText('Campo 1'), 'Marina');
    expect(botao).toBeDisabled();

    await userEvent.type(screen.getByLabelText('Campo 2'), 'terça');
    expect(botao).toBeEnabled();
  });

  it('envia os valores na ordem e avisa o painel para recarregar', async () => {
    montar();

    await userEvent.selectOptions(
      await screen.findByLabelText('Responder com template'),
      'template-1',
    );
    await userEvent.type(screen.getByLabelText('Campo 1'), 'Marina');
    await userEvent.type(screen.getByLabelText('Campo 2'), 'terça');
    await userEvent.click(screen.getByRole('button', { name: 'Enviar template' }));

    expect(api.enviarTemplateNaConversa).toHaveBeenCalledWith(
      'conversa-1',
      'template-1',
      ['Marina', 'terça'],
    );
    await waitFor(() => expect(aoEnviar).toHaveBeenCalled());
  });

  it('quem não assumiu a conversa não envia', async () => {
    montar(false);

    expect(await screen.findByLabelText('Responder com template')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Enviar template' })).toBeDisabled();
  });

  it('mostra o erro do servidor sem perder o que foi digitado', async () => {
    vi.mocked(api.enviarTemplateNaConversa).mockRejectedValue(
      new api.ApiError(400, 'O template ainda nao esta aprovado na Meta'),
    );

    montar();

    await userEvent.selectOptions(
      await screen.findByLabelText('Responder com template'),
      'template-1',
    );
    await userEvent.type(screen.getByLabelText('Campo 1'), 'Marina');
    await userEvent.type(screen.getByLabelText('Campo 2'), 'terça');
    await userEvent.click(screen.getByRole('button', { name: 'Enviar template' }));

    expect(
      await screen.findByText('O template ainda nao esta aprovado na Meta'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Campo 1')).toHaveValue('Marina');
  });
});
