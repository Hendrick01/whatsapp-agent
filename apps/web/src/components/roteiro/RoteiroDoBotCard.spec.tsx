import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../lib/api';
import { ApiError } from '../../lib/api';
import type { RoteiroDoBot, RoteiroPublico } from '../../types';
import { RoteiroDoBotCard } from './RoteiroDoBotCard';

vi.mock('../../lib/api', async (original) => ({
  ...(await original<typeof import('../../lib/api')>()),
  obterRoteiro: vi.fn(),
  salvarRoteiro: vi.fn(),
  historicoDoRoteiro: vi.fn(),
  versaoDoRoteiro: vi.fn(),
  restaurarRoteiro: vi.fn(),
}));

const padrao: RoteiroDoBot = {
  textos: {
    saudacao: 'Olá! Aqui é o atendimento da {empresa}.',
    perguntaNome: 'Como você prefere ser chamado(a)?',
    perguntaIdade: '[Obrigado, {nome}! ]Qual a sua idade?',
    perguntaServico: '[{nome}, ]qual desses serviços você procura?',
    nomeInvalido: 'Não entendi o nome.',
    idadeInvalida: 'Responda entre {idadeMinima} e {idadeMaxima}.',
    servicoInvalido: 'Toque em "{rotuloLista}".',
    perguntaUnidade: '[{nome}, ]qual unidade?',
    unidadeInvalida: 'Não achei a unidade.',
    unidadePelaLocalizacao: 'A mais perto é a {unidade}.',
    handoff: 'Pronto[, {nome}]! Já vou te passar.',
    handoffSemTriagem: 'Vou te passar para a equipe.',
    handoffForaDeHorario: 'Pronto[, {nome}]! A {empresa} volta[ {retorno}].',
    retornoAoAtendente: 'Oi de novo! Já foi para {atendente}.',
  },
  servicos: [
    { id: 'trat_limpeza', titulo: 'Limpeza' },
    { id: 'trat_implante', titulo: 'Implante' },
  ],
  rotuloLista: 'Ver serviços',
  perguntarIdade: true,
};

function publico(
  numero: number | null,
  roteiro: RoteiroDoBot = padrao,
): RoteiroPublico {
  return {
    numero,
    roteiro,
    padrao,
    definicoes: [
      {
        chave: 'saudacao',
        rotulo: 'Saudação',
        quando: 'Abre a conversa.',
        variaveis: ['empresa'],
        maximo: 400,
      },
      {
        chave: 'perguntaIdade',
        rotulo: 'Pergunta da idade',
        quando: 'Depois do nome.',
        variaveis: ['nome'],
        maximo: 300,
      },
    ],
    limites: {
      servicosMaximos: 3,
      tituloMaximo: 24,
      descricaoMaxima: 72,
      rotuloListaMaximo: 20,
    },
    fixos: {
      nomeDaClinica: 'Clínica Sorriso',
      consentimento: 'Você concorda?',
      botoesConsentimento: ['Aceito', 'Não aceito'],
    },
  };
}

const previa = () => screen.getByLabelText('Prévia no celular');

describe('RoteiroDoBotCard (Lote 3)', () => {
  beforeEach(() => {
    vi.mocked(api.obterRoteiro).mockResolvedValue(publico(null));
    vi.mocked(api.salvarRoteiro).mockResolvedValue(publico(1));
    vi.mocked(api.historicoDoRoteiro).mockResolvedValue([]);
  });

  it('a previa troca as variaveis e acompanha a digitacao', async () => {
    render(<RoteiroDoBotCard />);

    expect(
      await within(
        await screen.findByLabelText('Prévia no celular'),
      ).findByText(/Olá! Aqui é o atendimento da Clínica Sorriso\./),
    ).toBeInTheDocument();
    // Trecho entre colchetes com o nome de exemplo.
    expect(
      within(previa()).getByText('Obrigado, Maria! Qual a sua idade?'),
    ).toBeInTheDocument();

    const saudacao = screen.getByLabelText('Saudação');
    await userEvent.clear(saudacao);
    await userEvent.type(saudacao, 'Oi! Bem-vindo à {{empresa}');

    expect(
      within(previa()).getByText(/Oi! Bem-vindo à Clínica Sorriso/),
    ).toBeInTheDocument();
    expect(screen.getByText('Em uso: o roteiro padrão.')).toBeInTheDocument();
  });

  it('a cena fora do horario mostra a passagem para a fila com o retorno (Lote 5)', async () => {
    render(<RoteiroDoBotCard />);
    await screen.findByLabelText('Prévia no celular');

    await userEvent.selectOptions(screen.getByLabelText('Prévia'), 'foraDeHorario');

    expect(
      within(previa()).getByText(
        'Pronto, Maria! A Clínica Sorriso volta amanhã às 08:00.',
      ),
    ).toBeInTheDocument();
    // Sem horario calculavel, o trecho do retorno some.
    expect(
      within(previa()).getByText('Pronto, Maria! A Clínica Sorriso volta.'),
    ).toBeInTheDocument();
  });

  it('a cena de unidades mostra a pergunta, a lista e a escolha pela localizacao (Lote 5)', async () => {
    render(<RoteiroDoBotCard />);
    await screen.findByLabelText('Prévia no celular');

    await userEvent.selectOptions(screen.getByLabelText('Prévia'), 'unidades');

    expect(within(previa()).getByText('Maria, qual unidade?')).toBeInTheDocument();
    expect(within(previa()).getByText('Unidade Centro')).toBeInTheDocument();
    expect(
      within(previa()).getByText(/A mais perto é a Unidade Zona Sul./),
    ).toBeInTheDocument();
    expect(within(previa()).getByText('Não achei a unidade.')).toBeInTheDocument();
  });

  it('salva o rascunho dizendo sobre qual versao editou', async () => {
    render(<RoteiroDoBotCard />);
    const saudacao = await screen.findByLabelText('Saudação');

    expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled();

    await userEvent.type(saudacao, ' Tudo bem?');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() =>
      expect(api.salvarRoteiro).toHaveBeenCalledWith(
        expect.objectContaining({
          textos: expect.objectContaining({
            saudacao: 'Olá! Aqui é o atendimento da {empresa}. Tudo bem?',
          }),
        }),
        null,
      ),
    );
    expect(await screen.findByText(/Salvo como versão 1/)).toBeInTheDocument();
  });

  it('desligar a pergunta da idade tira o texto dela do editor e da previa (Lote 7)', async () => {
    render(<RoteiroDoBotCard />);
    const caixa = await screen.findByRole('checkbox', {
      name: 'Perguntar a idade do cliente na triagem',
    });

    expect(caixa).toBeChecked();
    expect(screen.getByLabelText('Pergunta da idade')).toBeInTheDocument();

    await userEvent.click(caixa);

    expect(screen.queryByLabelText('Pergunta da idade')).not.toBeInTheDocument();
    expect(
      within(previa()).queryByText('Obrigado, Maria! Qual a sua idade?'),
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() =>
      expect(api.salvarRoteiro).toHaveBeenCalledWith(
        expect.objectContaining({ perguntarIdade: false }),
        null,
      ),
    );
  });

  it('mostra o problema que a API apontou ao lado do campo', async () => {
    vi.mocked(api.salvarRoteiro).mockRejectedValue(
      new ApiError(400, '{paciente} não existe neste texto; use {nome}', {
        message: '{paciente} não existe neste texto; use {nome}',
        problemas: [
          {
            campo: 'textos.perguntaIdade',
            mensagem: '{paciente} não existe neste texto; use {nome}',
          },
        ],
      }),
    );
    render(<RoteiroDoBotCard />);

    await userEvent.type(
      await screen.findByLabelText('Pergunta da idade'),
      '!',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(
      await screen.findAllByText(
        '{paciente} não existe neste texto; use {nome}',
      ),
    ).not.toHaveLength(0);
    expect(screen.getByLabelText('Pergunta da idade')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
  });

  it('se outra pessoa salvou antes, oferece recarregar', async () => {
    vi.mocked(api.salvarRoteiro).mockRejectedValue(
      new ApiError(409, 'Outra pessoa salvou o roteiro enquanto você editava.'),
    );
    render(<RoteiroDoBotCard />);

    await userEvent.type(await screen.findByLabelText('Saudação'), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    vi.mocked(api.obterRoteiro).mockResolvedValue(publico(2));
    await userEvent.click(
      await screen.findByRole('button', { name: 'Recarregar a versão nova' }),
    );

    expect(await screen.findByText('Em uso: versão 2.')).toBeInTheDocument();
  });

  it('edita, ordena e limita a lista de servicos, e a previa mostra a lista', async () => {
    render(<RoteiroDoBotCard />);

    const nome = await screen.findByLabelText('Nome do serviço 2');
    await userEvent.clear(nome);
    await userEvent.type(nome, 'Implante dentário');
    await userEvent.click(
      screen.getByRole('button', { name: 'Subir Implante dentário' }),
    );

    const lista = within(previa()).getByLabelText('Lista aberta');
    expect(within(lista).getAllByRole('listitem')[0]).toHaveTextContent(
      'Implante dentário',
    );

    // Limite do teste: 3 servicos.
    await userEvent.click(
      screen.getByRole('button', { name: 'Adicionar serviço' }),
    );
    expect(
      screen.getByRole('button', { name: 'Adicionar serviço' }),
    ).toBeDisabled();

    await userEvent.click(
      screen.getByRole('button', { name: 'Tirar Limpeza' }),
    );
    expect(screen.queryByDisplayValue('Limpeza')).not.toBeInTheDocument();
  });

  it('volta um texto ao padrao', async () => {
    vi.mocked(api.obterRoteiro).mockResolvedValue(
      publico(1, {
        ...padrao,
        textos: { ...padrao.textos, saudacao: 'Oi da {empresa}' },
      }),
    );
    render(<RoteiroDoBotCard />);

    await screen.findByDisplayValue('Oi da {empresa}');
    await userEvent.click(
      screen.getByRole('button', { name: 'Voltar ao padrão' }),
    );

    expect(screen.getByLabelText('Saudação')).toHaveValue(
      'Olá! Aqui é o atendimento da {empresa}.',
    );
  });

  it('historico mostra o que mudou e restaura so depois de confirmar', async () => {
    vi.mocked(api.obterRoteiro).mockResolvedValue(publico(2));
    vi.mocked(api.historicoDoRoteiro).mockResolvedValue([
      {
        numero: 2,
        criadoEm: '2026-12-09T15:00:00.000Z',
        autor: 'Bia',
        restauradaDe: null,
        mudancas: ['Botão da lista'],
      },
      {
        numero: 1,
        criadoEm: '2026-12-08T15:00:00.000Z',
        autor: null,
        restauradaDe: null,
        mudancas: ['Saudação'],
      },
    ]);
    vi.mocked(api.restaurarRoteiro).mockResolvedValue(publico(3));
    render(<RoteiroDoBotCard />);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Ver histórico' }),
    );

    expect(
      await screen.findByText('Mudou: Botão da lista.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/usuário removido/)).toBeInTheDocument();

    // A versao em uso nao tem "Restaurar"; a 1 tem.
    const restaurar = screen.getAllByRole('button', { name: 'Restaurar' });
    expect(restaurar).toHaveLength(1);
    await userEvent.click(restaurar[0]);
    expect(api.restaurarRoteiro).not.toHaveBeenCalled();

    await userEvent.click(
      screen.getByRole('button', { name: 'Confirmar restauração' }),
    );

    await waitFor(() =>
      expect(api.restaurarRoteiro).toHaveBeenCalledWith(1, 2),
    );
    expect(
      await screen.findByText('Versão 1 restaurada como versão 3.'),
    ).toBeInTheDocument();
  });

  it('ver uma versao antiga na previa, sem mexer no rascunho', async () => {
    vi.mocked(api.obterRoteiro).mockResolvedValue(publico(2));
    vi.mocked(api.historicoDoRoteiro).mockResolvedValue([
      {
        numero: 1,
        criadoEm: '2026-12-08T15:00:00.000Z',
        autor: 'Bia',
        restauradaDe: null,
        mudancas: ['Saudação'],
      },
    ]);
    vi.mocked(api.versaoDoRoteiro).mockResolvedValue({
      numero: 1,
      roteiro: {
        ...padrao,
        textos: { ...padrao.textos, saudacao: 'Saudação antiga da {empresa}' },
      },
    });
    render(<RoteiroDoBotCard />);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Ver histórico' }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Ver na prévia' }),
    );

    expect(
      await within(previa()).findByText(/Saudação antiga da Clínica Sorriso/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Mostrando a versão 1/)).toBeInTheDocument();
    expect(screen.getByLabelText('Saudação')).toHaveValue(
      'Olá! Aqui é o atendimento da {empresa}.',
    );
  });
});
