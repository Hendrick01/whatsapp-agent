import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Avisos } from '../components/painel/Avisos';
import { FaixaDeAviso } from '../components/painel/FaixaDeAviso';
import { NotificacoesProvider } from './NotificacoesContext';

const { assinantes } = vi.hoisted(() => ({
  assinantes: new Map<string, ((payload: unknown) => void)[]>(),
}));

// Fake do canal de tempo real: guarda os handlers para o teste emitir eventos
// como o servidor emitiria, sem abrir socket nenhum.
vi.mock('./RealtimeContext', async () => {
  const { useEffect, useRef } = await import('react');

  return {
    useEventoRealtime(
      eventos: string | string[],
      handler: (payload: unknown) => void,
    ) {
      const handlerRef = useRef(handler);
      handlerRef.current = handler;

      const chave = (Array.isArray(eventos) ? eventos : [eventos]).join('|');

      useEffect(() => {
        const inscrito = (payload: unknown) => handlerRef.current(payload);

        for (const evento of chave.split('|')) {
          assinantes.set(evento, [...(assinantes.get(evento) ?? []), inscrito]);
        }

        return () => {
          for (const evento of chave.split('|')) {
            assinantes.set(
              evento,
              (assinantes.get(evento) ?? []).filter((f) => f !== inscrito),
            );
          }
        };
      }, [chave]);
    },
  };
});

vi.mock('../lib/api', () => ({
  obterResumoDeAvisos: vi.fn(),
}));

vi.mock('../lib/som', () => ({
  tocarAviso: vi.fn(),
  destravarSom: vi.fn(),
}));

vi.mock('../lib/notificacaoDoNavegador', () => ({
  mostrarNotificacao: vi.fn(),
  pedirPermissao: vi.fn(),
  permissaoAtual: vi.fn(() => 'granted'),
}));

const { obterResumoDeAvisos } = await import('../lib/api');
const { tocarAviso } = await import('../lib/som');
const { mostrarNotificacao, pedirPermissao, permissaoAtual } = await import(
  '../lib/notificacaoDoNavegador'
);

const EU = 'usuario-1';

function resumo(parcial: Record<string, number> = {}) {
  return {
    naFila: 2,
    sugeridasParaMim: 1,
    minhasConversas: 1,
    minhasNaoLidas: 1,
    pendentes: 3,
    ...parcial,
  };
}

// Emitir dentro de `act` porque o handler muda estado do provider: sem isso o
// React reclama e o assert pode rodar antes do re-render.
function emitir(evento: string, payload: unknown) {
  act(() => {
    for (const handler of assinantes.get(evento) ?? []) {
      handler(payload);
    }
  });
}

const mensagemNaFila = {
  conversaId: 'conversa-1',
  nome: 'Marina',
  telefone: '5511970000101',
  texto: 'Bom dia',
  tipoMensagem: 'TEXTO',
  statusConversa: 'AGUARDANDO',
  atendenteId: null,
  novoCliente: true,
};

function montar(ativo = true) {
  return render(
    <NotificacoesProvider usuarioId={EU} ativo={ativo}>
      <Avisos />
      <FaixaDeAviso aoAbrirConversa={vi.fn()} />
    </NotificacoesProvider>,
  );
}

function definirAbaOculta(oculta: boolean) {
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => oculta,
  });
}

describe('NotificacoesProvider (ETP13)', () => {
  beforeEach(() => {
    assinantes.clear();
    localStorage.clear();
    vi.mocked(obterResumoDeAvisos).mockResolvedValue(resumo());
    vi.mocked(permissaoAtual).mockReturnValue('granted');
    definirAbaOculta(false);
  });

  it('mostra o contador de atendimentos pendentes', async () => {
    montar();

    expect(await screen.findByText('3 pendentes')).toBeInTheDocument();
  });

  it('poe o contador no titulo da aba, que e o que se ve com o painel minimizado', async () => {
    montar();

    await waitFor(() =>
      expect(document.title).toBe('(3) Agente de WhatsApp'),
    );
  });

  it('nao deixa o titulo com contador quando nada esta pendente', async () => {
    vi.mocked(obterResumoDeAvisos).mockResolvedValue(resumo({ pendentes: 0 }));
    montar();

    await waitFor(() => expect(document.title).toBe('Agente de WhatsApp'));
  });

  it('toca o som quando um paciente entra na fila', async () => {
    montar();
    await screen.findByText('3 pendentes');

    emitir('atendimento:mensagem', mensagemNaFila);

    await waitFor(() => expect(tocarAviso).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Novo paciente na fila')).toBeInTheDocument();
  });

  it('nao toca de novo em rajada de mensagens', async () => {
    montar();
    await screen.findByText('3 pendentes');

    emitir('atendimento:mensagem', mensagemNaFila);
    emitir('atendimento:mensagem', { ...mensagemNaFila, conversaId: 'c2' });
    emitir('atendimento:mensagem', { ...mensagemNaFila, conversaId: 'c3' });

    await waitFor(() => expect(tocarAviso).toHaveBeenCalledTimes(1));
  });

  it('nao toca com o som desligado', async () => {
    montar();
    await screen.findByText('3 pendentes');

    await userEvent.click(
      screen.getByTitle('Desligar o som dos avisos'),
    );
    emitir('atendimento:mensagem', mensagemNaFila);

    await screen.findByText('Novo paciente na fila');
    expect(tocarAviso).not.toHaveBeenCalled();
  });

  it('lembra a escolha de silencio entre sessoes', async () => {
    localStorage.setItem('whatsapp-agent:som', 'desligado');
    montar();

    expect(await screen.findByTitle('Ligar o som dos avisos')).toBeInTheDocument();
  });

  it('so manda notificacao do navegador com a aba em segundo plano', async () => {
    montar();
    await screen.findByText('3 pendentes');

    emitir('atendimento:mensagem', mensagemNaFila);
    await screen.findByText('Novo paciente na fila');
    expect(mostrarNotificacao).not.toHaveBeenCalled();

    definirAbaOculta(true);
    emitir('fila:conversa-liberada', {
      conversaId: 'conversa-7',
      nome: 'João',
      motivo: 'inatividade',
    });

    await waitFor(() =>
      expect(mostrarNotificacao).toHaveBeenCalledWith(
        expect.objectContaining({ titulo: 'Conversa devolvida à fila' }),
      ),
    );
  });

  it('recarrega os contadores quando o atendimento se mexe', async () => {
    montar();
    await screen.findByText('3 pendentes');

    vi.mocked(obterResumoDeAvisos).mockResolvedValue(resumo({ pendentes: 7 }));
    emitir('fila:conversa-assumida', { conversaId: 'conversa-1' });

    expect(await screen.findByText('7 pendentes')).toBeInTheDocument();
  });

  it('oferece ativar o push so enquanto a permissao nao foi decidida', async () => {
    vi.mocked(permissaoAtual).mockReturnValue('default');
    vi.mocked(pedirPermissao).mockResolvedValue('granted');
    montar();

    await userEvent.click(screen.getByText('Ativar avisos'));

    expect(pedirPermissao).toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByText('Ativar avisos')).not.toBeInTheDocument(),
    );
  });

  it('avisa quando o navegador bloqueou as notificacoes', async () => {
    vi.mocked(permissaoAtual).mockReturnValue('denied');
    montar();

    expect(await screen.findByText('avisos bloqueados')).toBeInTheDocument();
  });

  it('nao busca contador nem avisa quando o provider esta inativo (dentista)', async () => {
    montar(false);

    emitir('atendimento:mensagem', mensagemNaFila);

    await waitFor(() => expect(obterResumoDeAvisos).not.toHaveBeenCalled());
    expect(tocarAviso).not.toHaveBeenCalled();
  });
});
