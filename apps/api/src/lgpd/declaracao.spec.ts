import { TipoMensagem } from '@prisma/client';
import { declaracaoDoTitular } from './declaracao';
import { DadosDoTitular } from './titular.service';

function dados(parcial: Partial<DadosDoTitular> = {}): DadosDoTitular {
  return {
    geradoEm: '2026-12-10T15:00:00.000Z',
    empresa: { nome: 'Sorriso Centro', fusoHorario: 'America/Sao_Paulo' },
    responsaveis: {
      controlador: {
        nome: 'Sorriso Centro',
        razaoSocial: 'Sorriso Centro Odontologia Ltda',
        documento: '12.ABC.345/01DE-35',
        encarregado: 'Ana Souza',
        contato: 'privacidade@sorriso.com.br',
      },
      operador: {
        nome: 'Plataforma Exemplo',
        documento: '11.222.333/0001-81',
        encarregado: null,
        contato: 'dpo@plataforma.test',
      },
    },
    compartilhamento: [
      { com: 'Meta (WhatsApp)', para: 'levar as mensagens' },
      { com: 'Servidor de transcrição (stt.exemplo.com)', para: 'converter os seus áudios' },
    ],
    guarda: {
      regra: 'lead',
      descricao: 'Você ainda não foi atendido: os dados ficam até 24 meses depois do último contato.',
      prazos: { leadMeses: 24, pacienteMeses: 60, recusaDias: 30 },
    },
    cadastro: {
      nome: 'Maria das Dores',
      telefone: '5511987654321',
      email: null,
      idade: null,
      cidade: 'São Paulo',
      assunto: 'Clareamento',
      observacoes: null,
      etapa: 'Orçamento',
      motivoDaPerda: null,
      retomarEm: '2026-12-20',
      origem: 'Instagram',
      campanha: 'Verão',
      etiquetas: ['VIP'],
      cadastradoEm: '2026-11-01T12:59:00.000Z',
      alteradoEm: '2026-12-01T10:00:00.000Z',
    },
    consentimento: {
      aceitoEm: '2026-11-01T13:00:00.000Z',
      versao: 2,
      texto: 'Para te atender, a Sorriso Centro guarda o seu nome.',
      recusadoEm: null,
    },
    importacao: null,
    conversas: [
      {
        iniciadaEm: '2026-11-01T12:59:00.000Z',
        encerradaEm: null,
        unidade: null,
        campanha: null,
        anuncio: 'Clareamento em dezembro',
        mensagens: [
          {
            enviadaEm: '2026-11-01T13:00:00.000Z',
            de: 'cliente',
            tipo: TipoMensagem.TEXTO,
            texto: 'Quero clarear <b>os dentes</b>',
            transcricao: null,
            arquivo: null,
            entrega: null,
          },
          {
            enviadaEm: '2026-11-01T13:02:00.000Z',
            de: 'cliente',
            tipo: TipoMensagem.IMAGEM,
            texto: null,
            transcricao: null,
            arquivo: 'arquivos/2026-11-01-foto #1.jpg',
            entrega: null,
          },
          {
            enviadaEm: '2026-11-01T13:03:00.000Z',
            de: 'cliente',
            tipo: TipoMensagem.AUDIO,
            texto: null,
            transcricao: 'pode ser amanha',
            arquivo: null,
            entrega: null,
          },
          {
            enviadaEm: '2026-11-01T13:05:00.000Z',
            de: 'equipe',
            tipo: TipoMensagem.TEXTO,
            texto: 'Temos horário amanhã',
            transcricao: null,
            arquivo: null,
            entrega: 'lida',
          },
        ],
      },
    ],
    agendamentos: [
      {
        inicioEm: '2026-12-15T17:00:00.000Z',
        duracaoMinutos: 45,
        situacao: 'Confirmado',
        profissional: 'Dra. Ana',
        procedimento: 'Clareamento',
        observacao: null,
        valor: '350.00',
        lembreteEnviadoEm: null,
      },
    ],
    historicoAnterior: [],
    ...parcial,
  };
}

describe('declaracao ao titular (Lote 11, art. 19, II)', () => {
  it('diz quem controla, com documento e encarregado, e quem opera', () => {
    const html = declaracaoDoTitular(dados());

    expect(html).toContain(
      '<strong>Sorriso Centro Odontologia Ltda</strong> (Sorriso Centro), 12.ABC.345/01DE-35 é a controladora',
    );
    expect(html).toContain(
      'Encarregado pelo tratamento de dados: Ana Souza, pelo contato <a href="mailto:privacidade@sorriso.com.br">',
    );
    expect(html).toContain('fornecido por Plataforma Exemplo (11.222.333/0001-81)');
  });

  it('sem encarregado nem contato preenchidos, nao inventa: aponta a conversa', () => {
    const base = dados();
    const html = declaracaoDoTitular({
      ...base,
      responsaveis: {
        ...base.responsaveis,
        controlador: {
          nome: 'Sorriso Centro',
          razaoSocial: null,
          documento: null,
          encarregado: null,
          contato: null,
        },
      },
    });

    expect(html).toContain('<strong>Sorriso Centro</strong> é a controladora');
    expect(html).not.toContain('Encarregado pelo tratamento');
    expect(html).toContain(
      'Para qualquer um desses pedidos, escreva na própria conversa do WhatsApp com a empresa.',
    );
  });

  it('datas no fuso da empresa', () => {
    const html = declaracaoDoTitular(dados());

    // 13:00 UTC = 10:00 em Sao Paulo.
    expect(html).toContain('Você aceitou o tratamento dos seus dados em 01/11/2026, 10:00');
    expect(html).toContain('Retomar o contato em</th><td>20/12/2026');
  });

  it('o texto aceito vai citado; recusa e falta de resposta tem frase propria', () => {
    expect(declaracaoDoTitular(dados())).toContain(
      '<p class="citacao">Para te atender, a Sorriso Centro guarda o seu nome.</p>',
    );

    const recusou = declaracaoDoTitular(
      dados({
        consentimento: {
          aceitoEm: null,
          versao: null,
          texto: null,
          recusadoEm: '2026-11-01T13:00:00.000Z',
        },
      }),
    );
    expect(recusou).toContain('Você não aceitou o pedido de consentimento em 01/11/2026');

    const semResposta = declaracaoDoTitular(
      dados({
        consentimento: { aceitoEm: null, versao: null, texto: null, recusadoEm: null },
      }),
    );
    expect(semResposta).toContain('Não há registro de que você tenha respondido');
  });

  it('de onde vieram: WhatsApp, origem, anuncio e o sistema anterior', () => {
    const html = declaracaoDoTitular(
      dados({
        importacao: {
          plataforma: 'Kommo',
          importadoEm: '2026-12-02T12:00:00.000Z',
          ultimoContatoLa: null,
        },
        historicoAnterior: [
          { enviadaEm: '2026-06-01T12:00:00.000Z', de: 'empresa', texto: 'Oi, tudo bem?' },
        ],
      }),
    );

    expect(html).toContain('Como você chegou, segundo o registro da empresa: Instagram, campanha Verão.');
    expect(html).toContain('começou por um anúncio: Clareamento em dezembro.');
    expect(html).toContain('veio do sistema que a empresa usava antes (Kommo), trazida em 02/12/2026.');
    expect(html).toContain('<h3>Mensagens do sistema anterior</h3>');
    expect(html).toContain('Oi, tudo bem?');
  });

  it('compartilhamento e prazo vem do que o servico apurou', () => {
    const html = declaracaoDoTitular(dados());

    expect(html).toContain('<li><strong>Meta (WhatsApp)</strong>: para levar as mensagens.</li>');
    expect(html).toContain('Servidor de transcrição (stt.exemplo.com)');
    expect(html).toContain('até 24 meses depois do último contato');
  });

  it('mensagens com o lado, o arquivo em link relativo codificado e a transcricao', () => {
    const html = declaracaoDoTitular(dados());

    expect(html).toContain('Em resumo: 1 conversa, 4 mensagens, 1 arquivo, 1 horário marcado.');
    expect(html).toContain('<a href="arquivos/2026-11-01-foto%20%231.jpg">Foto: 2026-11-01-foto #1.jpg</a>');
    expect(html).toContain('<em>Transcrição do áudio:</em> pode ser amanha');
    expect(html).toContain('Equipe da empresa · 01/11/2026, 10:05 · lida');

    const base = dados();
    const falhou = declaracaoDoTitular({
      ...base,
      conversas: [
        {
          ...base.conversas[0],
          mensagens: [{ ...base.conversas[0].mensagens[3], entrega: 'nao entregue' }],
        },
      ],
    });
    expect(falhou).toContain('· não entregue');
    expect(html).toContain('Clareamento · com Dra. Ana · R$ 350,00');
  });

  it('tudo o que veio de fora e escapado', () => {
    const html = declaracaoDoTitular(dados());

    expect(html).toContain('Quero clarear &lt;b&gt;os dentes&lt;/b&gt;');
    expect(html).not.toContain('<b>os dentes</b>');
  });
});
