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
  rascunhoDeConhecimento: vi.fn(),
  criarConhecimento: vi.fn(),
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
    confirmacao: null,
    servidor: { configurado: true, modelo: 'qwen2.5-7b-instruct' },
    podeMudarModo: true,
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

  it('sem fatos fixos: so o perfil e o modo, e nada alterado nao salva (Lote 6)', async () => {
    vi.mocked(api.obterAssistente).mockResolvedValue(
      painel({
        modo: 'COPILOTO',
        confirmacao: { por: 'Dra. Ana', em: '2026-12-09T12:00:00.000Z' },
      }),
    );
    render(<AssistenteCard />);

    const salvar = await screen.findByRole('button', { name: 'Salvar' });
    expect(salvar).toBeDisabled();
    expect(screen.queryByText(/Fatos da empresa/)).not.toBeInTheDocument();
    expect(screen.getByText(/só o que foi liberado/)).toBeInTheDocument();

    await userEvent.selectOptions(
      screen.getByLabelText('Jeito de falar'),
      'FORMAL',
    );
    await userEvent.click(salvar);

    await waitFor(() =>
      expect(api.alterarAssistente).toHaveBeenCalledWith({
        perfil: { ramo: '', tom: 'FORMAL' },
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
          conhecimentoId: 'k1',
          conhecimentoUsado: 'Endereço e como chegar',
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
    expect(screen.getByText(/já virou conhecimento/)).toBeInTheDocument();
    expect(
      screen.getByText(/citou “Endereço e como chegar”/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Ensinar isso' }),
    ).not.toBeInTheDocument();
  });

  it('ensinar isso: revisa o rascunho sem dado do cliente e salva (Lote 6)', async () => {
    vi.mocked(api.comparacaoDoAssistente).mockResolvedValue({
      dias: 30,
      resumo: { sugestoes: 1, enviadasSozinha: 0, respondidas: 1, usadas: 0 },
      itens: [
        {
          id: 's2',
          mensagemId: 'm2',
          modo: 'SOMBRA',
          texto: 'Vou confirmar com a equipe.',
          assunto: null,
          enviadaSozinha: false,
          motivo: null,
          usada: false,
          respondida: true,
          criadoEm: '2026-12-09T12:00:00.000Z',
          perguntaDoPaciente: 'Parcelam no cartão?',
          respostaDoAtendente: 'Oi Carla! Em até 3x sem juros.',
          duracaoMs: 900,
          conhecimentoId: null,
          conhecimentoUsado: null,
        },
      ],
    });
    vi.mocked(api.rascunhoDeConhecimento).mockResolvedValue({
      tipo: 'PERGUNTA',
      titulo: 'Parcelam no cartão?',
      conteudo: 'Oi [nome do cliente]! Em até 3x sem juros.',
      palavrasChave: [],
      avisos: ['Tiramos dados do cliente (nome, telefone ou e-mail).'],
    });
    vi.mocked(api.criarConhecimento).mockResolvedValue({
      id: 'k9',
      tipo: 'PERGUNTA',
      titulo: 'Parcelam no cartão?',
      conteudo: 'Em até 3x sem juros.',
      palavrasChave: [],
      ativo: true,
      respondeSozinha: false,
      origem: 'CORRECAO',
      atualizadoEm: '2026-12-09T12:00:00.000Z',
    });
    const avisado = vi.fn();
    window.addEventListener('secretaria:conhecimentos', avisado);
    render(<AssistenteCard />);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Ver comparação' }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Ensinar isso' }),
    );

    expect(api.rascunhoDeConhecimento).toHaveBeenCalledWith('s2');
    expect(
      await screen.findByText(/Tiramos dados do cliente/),
    ).toBeInTheDocument();
    const salvar = screen.getByRole('button', {
      name: 'Salvar no que ela sabe',
    });
    expect(salvar).toBeDisabled();

    const resposta = screen.getByLabelText('Resposta');
    await userEvent.clear(resposta);
    await userEvent.type(resposta, 'Em até 3x sem juros.');
    await userEvent.type(screen.getByLabelText(/Outras palavras/), 'parcelar');
    expect(salvar).toBeEnabled();
    await userEvent.click(salvar);

    await waitFor(() =>
      expect(api.criarConhecimento).toHaveBeenCalledWith({
        tipo: 'PERGUNTA',
        titulo: 'Parcelam no cartão?',
        conteudo: 'Em até 3x sem juros.',
        palavrasChave: ['parcelar'],
        sugestaoId: 's2',
      }),
    );
    expect(
      await screen.findByText(/já virou conhecimento/),
    ).toBeInTheDocument();
    expect(avisado).toHaveBeenCalled();
    window.removeEventListener('secretaria:conhecimentos', avisado);
  });
});
