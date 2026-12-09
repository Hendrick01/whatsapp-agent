import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ItemDaFila, ResumoDeConversa } from '../../types';
import { desde, ListaConversas } from './ListaConversas';

const naFila: ItemDaFila = {
  conversaId: 'conversa-fila',
  clienteId: 'cliente-1',
  nome: 'Marina Alves',
  telefone: '5511970000101',
  origem: 'Facebook',
  tratamento: 'Implante',
  ultimaMensagemEm: new Date().toISOString(),
  naoLidas: 2,
  esperandoDesde: new Date(Date.now() - 5 * 60000).toISOString(),
  atendenteSugeridoId: 'usuario-1',
  unidade: null,
};

const emAtendimento: ResumoDeConversa = {
  conversaId: 'conversa-minha',
  clienteId: 'cliente-2',
  nome: 'Rafael Lima',
  telefone: '5511970000102',
  status: 'EM_ATENDIMENTO',
  etapaBot: 'CONCLUIDA',
  atendenteId: 'usuario-1',
  atendenteSugeridoId: null,
  naoLidas: 3,
  ultimaMensagemEm: new Date().toISOString(),
  ultimaMensagem: 'Serve sim, obrigado!',
  origem: 'Orgânico',
  unidade: null,
};

function montar(props: Partial<Parameters<typeof ListaConversas>[0]> = {}) {
  const aoSelecionar = vi.fn();
  const aoAssumir = vi.fn();
  const aoTrocarAba = vi.fn();

  render(
    <ListaConversas
      aba="fila"
      aoTrocarAba={aoTrocarAba}
      busca=""
      aoBuscar={vi.fn()}
      fila={[naFila]}
      conversas={[emAtendimento]}
      selecionada={null}
      aoSelecionar={aoSelecionar}
      aoAssumir={aoAssumir}
      usuarioId="usuario-1"
      carregando={false}
      {...props}
    />,
  );

  return { aoSelecionar, aoAssumir, aoTrocarAba };
}

describe('ListaConversas', () => {
  it('mostra quem espera na fila com tratamento e origem', () => {
    montar();

    expect(screen.getByText('Marina Alves')).toBeInTheDocument();
    expect(screen.getByText(/Implante · Facebook/)).toBeInTheDocument();
  });

  it('mostra a unidade da conversa quando a clinica tem mais de uma (Lote 5)', () => {
    montar({ fila: [{ ...naFila, unidade: 'Zona Sul' }] });

    expect(screen.getByText('Zona Sul')).toHaveClass('etiqueta', 'unidade');
  });

  it('sem unidade, nenhuma etiqueta a mais', () => {
    const { container } = render(
      <ListaConversas
        aba="minhas"
        aoTrocarAba={vi.fn()}
        busca=""
        aoBuscar={vi.fn()}
        fila={[]}
        conversas={[emAtendimento]}
        selecionada={null}
        aoSelecionar={vi.fn()}
        aoAssumir={vi.fn()}
        usuarioId="usuario-1"
        carregando={false}
      />,
    );

    expect(container.querySelector('.etiqueta.unidade')).toBeNull();
  });

  it('conta a fila na aba', () => {
    montar();

    expect(screen.getByRole('button', { name: 'Fila (1)' })).toBeInTheDocument();
  });

  it('destaca a conversa sugerida para o atendente logado (ETP9)', () => {
    montar();

    expect(screen.getByText('sugerida para você')).toBeInTheDocument();
  });

  it('nao mostra a sugestao quando ela e de outro atendente', () => {
    montar({ fila: [{ ...naFila, atendenteSugeridoId: 'usuario-9' }] });

    expect(screen.queryByText('sugerida para você')).not.toBeInTheDocument();
  });

  it('assumir nao abre a conversa junto: sao duas acoes diferentes', async () => {
    const { aoAssumir, aoSelecionar } = montar();

    await userEvent.click(screen.getByRole('button', { name: 'Assumir' }));

    expect(aoAssumir).toHaveBeenCalledWith('conversa-fila');
    expect(aoSelecionar).not.toHaveBeenCalled();
  });

  it('clicar no item abre a conversa', async () => {
    const { aoSelecionar } = montar();

    await userEvent.click(screen.getByText('Marina Alves'));

    expect(aoSelecionar).toHaveBeenCalledWith('conversa-fila');
  });

  it('na aba minhas mostra previa, status e badge de nao lidas', () => {
    montar({ aba: 'minhas' });

    expect(screen.getByText('Serve sim, obrigado!')).toBeInTheDocument();
    expect(screen.getByText('em atendimento')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('avisa quando nao ha ninguem esperando', () => {
    montar({ fila: [] });

    expect(screen.getByText('Ninguém esperando na fila.')).toBeInTheDocument();
  });

  it('digitar na busca avisa o container', async () => {
    const aoBuscar = vi.fn();
    montar({ aoBuscar });

    await userEvent.type(screen.getByPlaceholderText(/Buscar/), 'ma');

    expect(aoBuscar).toHaveBeenCalled();
  });
});

describe('desde', () => {
  it('traduz o tempo decorrido para o painel', () => {
    const agora = Date.now();

    expect(desde(new Date(agora - 30_000).toISOString())).toBe('agora');
    expect(desde(new Date(agora - 5 * 60_000).toISOString())).toBe('há 5 min');
    expect(desde(new Date(agora - 3 * 3_600_000).toISOString())).toBe('há 3 h');
    expect(desde(new Date(agora - 2 * 86_400_000).toISOString())).toBe('há 2 d');
    expect(desde(null)).toBe('');
  });
});
