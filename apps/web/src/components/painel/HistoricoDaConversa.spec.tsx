import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type {
  DetalheDaConversa,
  MensagemDoPainel,
  RespostaRapida,
  SugestaoDoAssistente,
} from '../../types';
import { HistoricoDaConversa } from './HistoricoDaConversa';

const detalhe: DetalheDaConversa = {
  conversaId: 'conversa-1',
  status: 'EM_ATENDIMENTO',
  etapaBot: 'CONCLUIDA',
  atendenteId: 'usuario-1',
  assumidaEm: new Date().toISOString(),
  dentroDaJanela: true,
  unidade: null,
  cliente: {
    id: 'cliente-1',
    nome: 'Rafael Lima',
    telefone: '5511970000102',
    email: null,
    idade: 30,
    cidade: null,
    origem: 'Orgânico',
    campanha: null,
    tratamento: 'Limpeza',
    statusFunil: 'EM_ATENDIMENTO',
    observacoes: null,
    criadoEm: new Date().toISOString(),
    consentimentoEm: new Date().toISOString(),
    consentimentoVersao: 2,
    consentimentoRecusadoEm: null,
    anonimizadoEm: null,
  },
  dentista: null,
};

const mensagens: MensagemDoPainel[] = [
  {
    id: 'm1',
    remetente: 'CLIENTE',
    tipo: 'TEXTO',
    texto: 'Bom dia, preciso remarcar',
    arquivoNome: null,
    arquivoMime: null,
    arquivoDisponivel: false,
    statusEntrega: 'ENTREGUE',
    erro: null,
    usuarioId: null,
    enviadaEm: new Date().toISOString(),
  },
  {
    id: 'm2',
    remetente: 'SISTEMA',
    tipo: 'TEXTO',
    texto: 'Atendimento assumido por ana@clinica.local.',
    arquivoNome: null,
    arquivoMime: null,
    arquivoDisponivel: false,
    statusEntrega: 'INTERNA',
    erro: null,
    usuarioId: null,
    enviadaEm: new Date().toISOString(),
  },
  {
    id: 'm3',
    remetente: 'ATENDENTE',
    tipo: 'TEXTO',
    texto: 'Claro! Tenho sábado às 9h.',
    arquivoNome: null,
    arquivoMime: null,
    arquivoDisponivel: false,
    statusEntrega: 'FALHOU',
    erro: '131047 - fora da janela',
    usuarioId: 'usuario-1',
    enviadaEm: new Date().toISOString(),
  },
];

const respostasRapidas: RespostaRapida[] = [
  {
    id: 'r1',
    atalho: 'pix',
    texto: 'Nossa chave pix é o CNPJ 12.345.678/0001-90.',
    atualizadoEm: new Date().toISOString(),
  },
  {
    id: 'r2',
    atalho: 'preparo',
    texto: 'Venha em jejum de 2 horas.',
    atualizadoEm: new Date().toISOString(),
  },
];

function montar(props: Partial<Parameters<typeof HistoricoDaConversa>[0]> = {}) {
  const aoEnviar = vi.fn();
  const aoAssumir = vi.fn();
  const aoLiberar = vi.fn();
  const aoEnviarTemplate = vi.fn();

  render(
    <HistoricoDaConversa
      detalhe={detalhe}
      mensagens={mensagens}
      usuarioId="usuario-1"
      enviando={false}
      erro={null}
      aoEnviar={aoEnviar}
      aoEnviarTemplate={aoEnviarTemplate}
      aoAssumir={aoAssumir}
      aoLiberar={aoLiberar}
      {...props}
    />,
  );

  return { aoEnviar, aoAssumir, aoLiberar };
}

describe('HistoricoDaConversa', () => {
  it('pede que o atendente escolha uma conversa quando nao ha nenhuma aberta', () => {
    montar({ detalhe: null });

    expect(screen.getByText(/Escolha uma conversa/)).toBeInTheDocument();
  });

  it('mostra mensagens do paciente, do sistema e do atendente', () => {
    montar();

    expect(screen.getByText('Bom dia, preciso remarcar')).toBeInTheDocument();
    expect(
      screen.getByText('Atendimento assumido por ana@clinica.local.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Claro! Tenho sábado às 9h.')).toBeInTheDocument();
  });

  it('mostra o motivo da falha de entrega, em vez de esconder o erro', () => {
    montar();

    expect(screen.getByText(/131047 - fora da janela/)).toBeInTheDocument();
  });

  describe('anexo (Lote 2)', () => {
    const foto = () =>
      new File([new Uint8Array([0xff, 0xd8, 0xff])], 'raio-x.jpg', {
        type: 'image/jpeg',
      });

    it('manda o arquivo com o texto como legenda', async () => {
      const { aoEnviar } = montar();

      await userEvent.upload(screen.getByLabelText('Escolher arquivo'), foto());
      expect(screen.getByText(/raio-x\.jpg/)).toBeInTheDocument();

      await userEvent.type(
        screen.getByPlaceholderText('Legenda (opcional)'),
        'Segue o exame{Enter}',
      );

      expect(aoEnviar).toHaveBeenCalledWith('Segue o exame', expect.any(File));
      expect(aoEnviar.mock.calls[0][1].name).toBe('raio-x.jpg');
      expect(screen.queryByText(/raio-x\.jpg/)).not.toBeInTheDocument();
    });

    it('arquivo sem legenda tambem pode sair', async () => {
      const { aoEnviar } = montar();

      await userEvent.upload(screen.getByLabelText('Escolher arquivo'), foto());
      await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));

      expect(aoEnviar).toHaveBeenCalledWith('', expect.any(File));
    });

    it('remover tira o anexo antes de enviar', async () => {
      const { aoEnviar } = montar();

      await userEvent.upload(screen.getByLabelText('Escolher arquivo'), foto());
      await userEvent.click(screen.getByRole('button', { name: 'Remover anexo' }));
      await userEvent.type(
        screen.getByPlaceholderText(/Escreva sua resposta/),
        'So texto{Enter}',
      );

      expect(aoEnviar).toHaveBeenCalledWith('So texto');
    });

    it('arquivo grande demais nem e anexado', async () => {
      montar();
      const grande = new File([new Uint8Array(17 * 1024 * 1024)], 'video.mp4', {
        type: 'video/mp4',
      });

      await userEvent.upload(screen.getByLabelText('Escolher arquivo'), grande);

      expect(screen.getByText('Arquivo acima de 16 MB')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled();
    });

    it('sem a conversa assumida, nao da para anexar', () => {
      montar({ usuarioId: 'outra-pessoa' });

      expect(screen.getByRole('button', { name: 'Anexar arquivo' })).toBeDisabled();
    });
  });

  it('envia com Enter e limpa o campo', async () => {
    const { aoEnviar } = montar();
    const campo = screen.getByPlaceholderText(/Escreva sua resposta/);

    await userEvent.type(campo, 'Perfeito{Enter}');

    expect(aoEnviar).toHaveBeenCalledWith('Perfeito');
    expect(campo).toHaveValue('');
  });

  it('Shift+Enter quebra linha em vez de enviar', async () => {
    const { aoEnviar } = montar();

    await userEvent.type(
      screen.getByPlaceholderText(/Escreva sua resposta/),
      'linha{Shift>}{Enter}{/Shift}',
    );

    expect(aoEnviar).not.toHaveBeenCalled();
  });

  it('nao envia mensagem vazia', async () => {
    const { aoEnviar } = montar();

    await userEvent.type(screen.getByPlaceholderText(/Escreva sua resposta/), '   {Enter}');

    expect(aoEnviar).not.toHaveBeenCalled();
  });

  it('bloqueia o envio de quem nao assumiu (exclusividade da ETP8)', () => {
    montar({ detalhe: { ...detalhe, atendenteId: 'outro-atendente' } });

    expect(
      screen.getByPlaceholderText(/Assuma a conversa para poder responder/),
    ).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Assumir de outro' })).toBeInTheDocument();
  });

  it('oferece devolver a fila para quem assumiu', async () => {
    const { aoLiberar } = montar();

    await userEvent.click(screen.getByRole('button', { name: 'Devolver à fila' }));

    expect(aoLiberar).toHaveBeenCalled();
  });

  it('avisa e bloqueia o composer fora da janela de 24h (ETP2)', () => {
    montar({ detalhe: { ...detalhe, dentroDaJanela: false } });

    expect(screen.getByText(/Fora da janela de 24 h/)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Escreva sua resposta/)).toBeDisabled();
  });

  describe('respostas rápidas (Lote 2)', () => {
    it('com "/" a lista abre; Enter põe o texto no campo sem enviar', async () => {
      const { aoEnviar } = montar({ respostasRapidas });
      const campo = screen.getByPlaceholderText(/Escreva sua resposta/);

      await userEvent.type(campo, '/p');
      expect(screen.getAllByRole('option')).toHaveLength(2);

      await userEvent.keyboard('{Enter}');

      expect(aoEnviar).not.toHaveBeenCalled();
      expect(campo).toHaveValue('Nossa chave pix é o CNPJ 12.345.678/0001-90.');
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

      await userEvent.keyboard('{Enter}');
      expect(aoEnviar).toHaveBeenCalledWith(
        'Nossa chave pix é o CNPJ 12.345.678/0001-90.',
      );
    });

    it('setas escolhem outra opção', async () => {
      montar({ respostasRapidas });
      const campo = screen.getByPlaceholderText(/Escreva sua resposta/);

      await userEvent.type(campo, '/{ArrowDown}{Tab}');

      expect(campo).toHaveValue('Venha em jejum de 2 horas.');
    });

    it('Esc fecha a lista e o Enter volta a enviar', async () => {
      const { aoEnviar } = montar({ respostasRapidas });

      await userEvent.type(
        screen.getByPlaceholderText(/Escreva sua resposta/),
        '/pix{Escape}',
      );
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

      await userEvent.keyboard('{Enter}');
      expect(aoEnviar).toHaveBeenCalledWith('/pix');
    });

    it('clique na opção também escolhe', async () => {
      montar({ respostasRapidas });
      const campo = screen.getByPlaceholderText(/Escreva sua resposta/);

      await userEvent.type(campo, '/');
      await userEvent.click(screen.getByText('/preparo'));

      expect(campo).toHaveValue('Venha em jejum de 2 horas.');
    });
  });

  it('mostra o erro devolvido pelo servidor', () => {
    montar({ erro: 'Assuma a conversa antes de responder o paciente' });

    expect(
      screen.getByText('Assuma a conversa antes de responder o paciente'),
    ).toBeInTheDocument();
  });

  describe('assistente de IA (Lote 3)', () => {
    const sugestao = (
      parcial: Partial<SugestaoDoAssistente> = {},
    ): SugestaoDoAssistente => ({
      id: 's1',
      mensagemId: 'm1',
      modo: 'COPILOTO',
      texto: 'Claro! Qual dia fica melhor para você?',
      assunto: null,
      enviadaSozinha: false,
      motivo: null,
      usada: false,
      respondida: false,
      criadoEm: new Date().toISOString(),
      ...parcial,
    });

    it('copiloto: "Usar esta resposta" leva o texto ao campo e o envio diz qual sugestao foi', async () => {
      const { aoEnviar } = montar({ sugestoesDoAssistente: [sugestao()] });

      expect(screen.getByLabelText('Sugestão do assistente')).toHaveTextContent(
        'Qual dia fica melhor',
      );
      await userEvent.click(
        screen.getByRole('button', { name: 'Usar esta resposta' }),
      );

      const campo = screen.getByPlaceholderText(/Escreva sua resposta/);
      expect(campo).toHaveValue('Claro! Qual dia fica melhor para você?');

      await userEvent.type(campo, ' Temos sábado.{Enter}');

      expect(aoEnviar).toHaveBeenCalledWith(
        'Claro! Qual dia fica melhor para você? Temos sábado.',
        undefined,
        's1',
      );
    });

    it('apagar o texto desfaz a ligacao com a sugestao', async () => {
      const { aoEnviar } = montar({ sugestoesDoAssistente: [sugestao()] });

      await userEvent.click(
        screen.getByRole('button', { name: 'Usar esta resposta' }),
      );
      const campo = screen.getByPlaceholderText(/Escreva sua resposta/);
      await userEvent.clear(campo);
      await userEvent.type(campo, 'Outra coisa{Enter}');

      expect(aoEnviar).toHaveBeenCalledWith('Outra coisa');
    });

    it('sombra mostra a nota sem o botao; respondida tambem nao tem botao', () => {
      montar({
        sugestoesDoAssistente: [
          sugestao({ id: 'a', modo: 'SOMBRA', texto: 'Sugestão sombra' }),
          sugestao({ id: 'b', respondida: true, texto: 'Já respondida' }),
        ],
      });

      expect(screen.getByText(/só para a equipe/)).toBeInTheDocument();
      expect(screen.getByText('Já respondida', { exact: false })).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Usar esta resposta' }),
      ).not.toBeInTheDocument();
    });

    it('sem a conversa assumida, nao oferece usar', () => {
      montar({
        usuarioId: 'outro',
        sugestoesDoAssistente: [sugestao()],
      });

      expect(
        screen.queryByRole('button', { name: 'Usar esta resposta' }),
      ).not.toBeInTheDocument();
    });

    it('mostra por que nao saiu sozinha, e esconde a que saiu', () => {
      montar({
        sugestoesDoAssistente: [
          sugestao({ id: 'a', modo: 'SOZINHA', motivo: 'Assunto de saúde' }),
          sugestao({ id: 'b', enviadaSozinha: true, texto: 'Texto que saiu' }),
        ],
      });

      expect(
        screen.getByText('Não saiu sozinha: Assunto de saúde'),
      ).toBeInTheDocument();
      expect(screen.queryByText('Texto que saiu')).not.toBeInTheDocument();
    });
  });

  it('mostra a transcricao do audio embaixo dele, como nota da equipe (Lote 3)', () => {
    montar({
      mensagens: [
        {
          ...mensagens[0],
          id: 'audio-1',
          tipo: 'AUDIO',
          texto: null,
          arquivoMime: 'audio/ogg',
          transcricao: 'Oi, vocês atendem sábado?',
        },
      ],
    });

    expect(screen.getByLabelText('Transcrição do áudio')).toHaveTextContent(
      'Transcrição · só a equipe vêOi, vocês atendem sábado?',
    );
  });

  it('no celular, o botao de voltar devolve a lista (Lote 3)', async () => {
    const aoVoltar = vi.fn();
    montar({ aoVoltar });

    await userEvent.click(
      screen.getByRole('button', { name: 'Voltar às conversas' }),
    );

    expect(aoVoltar).toHaveBeenCalled();
  });
});
