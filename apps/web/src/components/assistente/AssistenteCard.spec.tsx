import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../lib/api';
import type { PainelDoAssistente } from '../../types';
import { AssistenteCard } from './AssistenteCard';

vi.mock('../../lib/api', async (original) => ({
  ...(await original<typeof import('../../lib/api')>()),
  obterAssistente: vi.fn(),
  alterarAssistente: vi.fn(),
  comparacaoDoAssistente: vi.fn(),
}));

const CONFIRMACOES = [
  { chave: 'avisoDePrivacidade', texto: 'O aviso de privacidade diz.' },
  { chave: 'contratoSemTreino', texto: 'O contrato proíbe treino.' },
  { chave: 'transferencia', texto: 'Há base legal para a transferência.' },
  { chave: 'revisaoJuridica', texto: 'Houve revisão jurídica.' },
];

function painel(parcial: Partial<PainelDoAssistente> = {}): PainelDoAssistente {
  return {
    modo: 'DESLIGADO',
    perfil: { ramo: '', tom: 'CORDIAL' },
    tons: [
      { chave: 'CORDIAL', rotulo: 'cordial e direta' },
      {
        chave: 'FORMAL',
        rotulo: 'formal, tratando o cliente por senhor ou senhora',
      },
      { chave: 'DESCONTRAIDO', rotulo: 'descontraída e próxima, sem gíria' },
    ],
    fatos: { endereco: '', horario: '', convenios: '', pagamento: '' },
    confirmacao: null,
    servidor: { configurado: true, modelo: 'qwen2.5-7b-instruct' },
    podeMudarModo: true,
    assuntos: [
      { chave: 'endereco', rotulo: 'Endereço e como chegar' },
      { chave: 'horario', rotulo: 'Horário de funcionamento' },
      { chave: 'convenios', rotulo: 'Convênios aceitos' },
      { chave: 'pagamento', rotulo: 'Formas de pagamento' },
    ],
    confirmacoes: CONFIRMACOES,
    ...parcial,
  };
}

describe('AssistenteCard (Lote 3)', () => {
  beforeEach(() => {
    vi.mocked(api.obterAssistente).mockResolvedValue(painel());
    vi.mocked(api.alterarAssistente).mockResolvedValue(
      painel({
        modo: 'SOMBRA',
        confirmacao: { por: 'Dra. Ana', em: '2026-12-09T12:00:00.000Z' },
      }),
    );
  });

  it('ligar pela primeira vez pede as quatro confirmacoes', async () => {
    render(<AssistenteCard />);

    await userEvent.click(await screen.findByLabelText(/Sombra/));
    const salvar = screen.getByRole('button', { name: 'Salvar' });
    expect(salvar).toBeDisabled();

    for (const { texto } of CONFIRMACOES) {
      await userEvent.click(screen.getByLabelText(texto));
    }
    expect(salvar).toBeEnabled();
    await userEvent.click(salvar);

    await waitFor(() =>
      expect(api.alterarAssistente).toHaveBeenCalledWith({
        modo: 'SOMBRA',
        fatos: { endereco: '', horario: '', convenios: '', pagamento: '' },
        confirmacoes: CONFIRMACOES.map((c) => c.chave),
      }),
    );
    expect(
      await screen.findByText(/confirmados por Dra. Ana/),
    ).toBeInTheDocument();
  });

  it('secretaria nova: diz o que a empresa faz e o jeito de falar (Lote 6)', async () => {
    render(<AssistenteCard />);

    expect(
      await screen.findByRole('heading', { name: 'Secretária de IA' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Em branco, ela não supõe o ramo/),
    ).toBeInTheDocument();

    await userEvent.type(
      screen.getByLabelText('O que a empresa faz'),
      'loja de roupas',
    );
    await userEvent.selectOptions(
      screen.getByLabelText('Jeito de falar'),
      'DESCONTRAIDO',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() =>
      expect(api.alterarAssistente).toHaveBeenCalledWith(
        expect.objectContaining({
          perfil: { ramo: 'loja de roupas', tom: 'DESCONTRAIDO' },
        }),
      ),
    );
    expect(api.alterarAssistente).not.toHaveBeenCalledWith(
      expect.objectContaining({ modo: expect.anything() }),
    );
  });

  it('edita um fato sem mexer no modo', async () => {
    vi.mocked(api.obterAssistente).mockResolvedValue(
      painel({
        modo: 'COPILOTO',
        confirmacao: { por: 'Dra. Ana', em: '2026-12-09T12:00:00.000Z' },
      }),
    );
    render(<AssistenteCard />);

    await userEvent.type(
      await screen.findByLabelText('Formas de pagamento'),
      'Pix e cartão',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() =>
      expect(api.alterarAssistente).toHaveBeenCalledWith({
        fatos: {
          endereco: '',
          horario: '',
          convenios: '',
          pagamento: 'Pix e cartão',
        },
      }),
    );
  });

  it('supervisao ve o modo, mas nao muda', async () => {
    vi.mocked(api.obterAssistente).mockResolvedValue(
      painel({ podeMudarModo: false }),
    );
    render(<AssistenteCard />);

    expect(await screen.findByLabelText(/Copiloto/)).toBeDisabled();
    expect(
      screen.getByText('Só o administrador muda o modo.'),
    ).toBeInTheDocument();
  });

  it('avisa quando o servidor nao tem modelo', async () => {
    vi.mocked(api.obterAssistente).mockResolvedValue(
      painel({ servidor: { configurado: false, modelo: null } }),
    );
    render(<AssistenteCard />);

    expect(
      await screen.findByText(/ainda não tem um modelo configurado/),
    ).toBeInTheDocument();
  });

  it('mostra a sugestao ao lado do que a equipe respondeu', async () => {
    vi.mocked(api.comparacaoDoAssistente).mockResolvedValue({
      dias: 30,
      resumo: { sugestoes: 4, enviadasSozinha: 1, respondidas: 2, usadas: 1 },
      itens: [
        {
          id: 's1',
          mensagemId: 'm1',
          modo: 'COPILOTO',
          texto: 'Ficamos na Rua das Flores, 100.',
          assunto: 'endereco',
          enviadaSozinha: false,
          motivo: null,
          usada: true,
          respondida: true,
          criadoEm: '2026-12-09T12:00:00.000Z',
          perguntaDoPaciente: 'Qual o endereço?',
          respostaDoAtendente: 'Rua das Flores, 100, perto da praça.',
          duracaoMs: 1500,
        },
      ],
    });
    render(<AssistenteCard />);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Ver comparação' }),
    );

    expect(await screen.findByText(/4 sugestões/)).toBeInTheDocument();
    expect(screen.getByText(/50% das respondidas/)).toBeInTheDocument();
    expect(
      screen.getByText('Rua das Flores, 100, perto da praça.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/usada com o botão/)).toBeInTheDocument();
  });
});
