import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AutomacoesCard } from './AutomacoesCard';

const { listarAutomacoes } = vi.hoisted(() => ({ listarAutomacoes: vi.fn() }));

vi.mock('../lib/api', () => ({ listarAutomacoes }));

const regras = [
  {
    nome: 'AVISO_SEM_RESPOSTA',
    descricao: 'Conversa esperando ha mais de 10 minutos na fila avisa a equipe',
    template: null,
    minutos: 10,
  },
  {
    nome: 'LEMBRETE_DE_CONSULTA',
    descricao: 'Horario marcado nas proximas 24h recebe lembrete',
    template: 'lembrete_consulta',
    minutos: 1440,
  },
];

describe('AutomacoesCard', () => {
  beforeEach(() => {
    listarAutomacoes.mockResolvedValue({
      ativas: true,
      ativasNaClinica: true,
      regras,
    });
  });

  it('lista o que o sistema dispara em nome da clinica', async () => {
    render(<AutomacoesCard />);

    expect(
      await screen.findByText(/Horario marcado nas proximas 24h recebe lembrete/),
    ).toBeInTheDocument();
  });

  it('separa o que custa mensagem do que e aviso interno', async () => {
    render(<AutomacoesCard />);

    expect(
      await screen.findByText(/Aviso interno para a equipe, sem custo/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/template "lembrete_consulta"/),
    ).toBeInTheDocument();
  });

  it('avisa quando as automacoes estao desligadas', async () => {
    listarAutomacoes.mockResolvedValue({
      ativas: false,
      ativasNaClinica: true,
      regras,
    });
    render(<AutomacoesCard />);

    expect(
      await screen.findByRole('heading', { name: /desligadas/ }),
    ).toBeInTheDocument();
  });

  it('avisa quando a chave da clínica está desligada (Lote 2)', async () => {
    listarAutomacoes.mockResolvedValue({
      ativas: true,
      ativasNaClinica: false,
      regras,
    });
    render(<AutomacoesCard />);

    expect(
      await screen.findByRole('heading', { name: /desligadas/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Empresa → Recursos/)).toBeInTheDocument();
  });

  it('mostra o erro quando a consulta falha', async () => {
    listarAutomacoes.mockRejectedValue(new Error('Erro 500'));
    render(<AutomacoesCard />);

    expect(await screen.findByText('Erro 500')).toBeInTheDocument();
  });
});
