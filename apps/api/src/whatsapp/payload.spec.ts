import { StatusEntrega, TipoMensagem } from '@prisma/client';
import {
  CorpoWebhookMeta,
  EventoMensagemRecebida,
  EventoStatusMensagem,
  EventoTemplate,
  extrairEventos,
  momentoDoEvento,
  serializarEvento,
  statusSubstituiveis,
} from './payload';

const PHONE_NUMBER_ID = '109876543210987';
const WABA_ID = '102938475610111';
const TELEFONE = '5511987654321';
const TIMESTAMP = '1755000000';

function corpo(valor: Record<string, unknown>): CorpoWebhookMeta {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: WABA_ID,
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '551140028922',
                phone_number_id: PHONE_NUMBER_ID,
              },
              ...valor,
            },
          },
        ],
      },
    ],
  };
}

function comMensagem(mensagem: Record<string, unknown>): CorpoWebhookMeta {
  return corpo({
    contacts: [{ wa_id: TELEFONE, profile: { name: 'Maria Souza' } }],
    messages: [
      { id: 'wamid.TESTE1', from: TELEFONE, timestamp: TIMESTAMP, ...mensagem },
    ],
  });
}

function mensagemDe(corpoWebhook: CorpoWebhookMeta): EventoMensagemRecebida {
  const evento = extrairEventos(corpoWebhook)[0];

  if (evento.tipo !== 'MENSAGEM_RECEBIDA') {
    throw new Error(`esperava MENSAGEM_RECEBIDA, veio ${evento.tipo}`);
  }

  return evento;
}

describe('extrairEventos', () => {
  it('extrai mensagem de texto com contato, numero e horario', () => {
    const evento = mensagemDe(comMensagem({ type: 'text', text: { body: 'Ola' } }));

    expect(evento).toMatchObject({
      chaveDedup: 'msg:wamid.TESTE1',
      waMessageId: 'wamid.TESTE1',
      telefone: TELEFONE,
      nomePerfil: 'Maria Souza',
      tipoMensagem: TipoMensagem.TEXTO,
      texto: 'Ola',
      phoneNumberId: PHONE_NUMBER_ID,
      wabaId: WABA_ID,
    });
    expect(evento.enviadaEm.toISOString()).toBe(
      new Date(Number(TIMESTAMP) * 1000).toISOString(),
    );
  });

  it('guarda no payload o metadata e o contato, nao so a mensagem', () => {
    // A Fase 5 precisa do nome de perfil, que vem em contacts[] e nao na
    // mensagem; sem o envelope, um reprocessamento perderia esse dado.
    const evento = mensagemDe(comMensagem({ type: 'text', text: { body: 'Ola' } }));

    expect(evento.payload).toMatchObject({
      metadata: { phone_number_id: PHONE_NUMBER_ID },
      contato: { wa_id: TELEFONE },
      mensagem: { id: 'wamid.TESTE1' },
    });
  });

  it('mapeia os tipos de midia e preserva id, mime e legenda', () => {
    const evento = mensagemDe(
      comMensagem({
        type: 'image',
        image: {
          id: '1234567890',
          mime_type: 'image/jpeg',
          sha256: 'abc',
          caption: 'foto do dente',
        },
      }),
    );

    expect(evento.tipoMensagem).toBe(TipoMensagem.IMAGEM);
    expect(evento.texto).toBe('foto do dente');
    expect(evento.midia).toEqual({
      id: '1234567890',
      mime: 'image/jpeg',
      sha256: 'abc',
      legenda: 'foto do dente',
      nome: undefined,
    });
  });

  it('mapeia documento com nome de arquivo', () => {
    const evento = mensagemDe(
      comMensagem({
        type: 'document',
        document: {
          id: '999',
          mime_type: 'application/pdf',
          filename: 'exame.pdf',
        },
      }),
    );

    expect(evento.tipoMensagem).toBe(TipoMensagem.DOCUMENTO);
    expect(evento.midia?.nome).toBe('exame.pdf');
  });

  it('mapeia audio, video e sticker', () => {
    const casos: [Record<string, unknown>, TipoMensagem][] = [
      [{ type: 'audio', audio: { id: '1', voice: true } }, TipoMensagem.AUDIO],
      [{ type: 'video', video: { id: '2' } }, TipoMensagem.VIDEO],
      [{ type: 'sticker', sticker: { id: '3' } }, TipoMensagem.STICKER],
    ];

    for (const [mensagem, esperado] of casos) {
      expect(mensagemDe(comMensagem(mensagem)).tipoMensagem).toBe(esperado);
    }
  });

  it('extrai localizacao', () => {
    const evento = mensagemDe(
      comMensagem({
        type: 'location',
        location: {
          latitude: -23.5,
          longitude: -46.6,
          name: 'Clinica',
          address: 'Rua A, 100',
        },
      }),
    );

    expect(evento.tipoMensagem).toBe(TipoMensagem.LOCALIZACAO);
    expect(evento.localizacao).toMatchObject({ latitude: -23.5, nome: 'Clinica' });
  });

  it('extrai o id do botao interativo, base da triagem da ETP11', () => {
    const evento = mensagemDe(
      comMensagem({
        type: 'interactive',
        interactive: {
          type: 'button_reply',
          button_reply: { id: 'menu_agendar', title: 'Agendar consulta' },
        },
      }),
    );

    expect(evento.tipoMensagem).toBe(TipoMensagem.INTERATIVO);
    expect(evento.respostaId).toBe('menu_agendar');
    expect(evento.texto).toBe('Agendar consulta');
  });

  it('extrai o item escolhido em uma lista', () => {
    const evento = mensagemDe(
      comMensagem({
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: { id: 'trat_implante', title: 'Implante' },
        },
      }),
    );

    expect(evento.respostaId).toBe('trat_implante');
    expect(evento.texto).toBe('Implante');
  });

  it('trata resposta rapida de template (type button) como interativa', () => {
    const evento = mensagemDe(
      comMensagem({
        type: 'button',
        button: { payload: 'confirmar_consulta', text: 'Confirmar' },
      }),
    );

    expect(evento.tipoMensagem).toBe(TipoMensagem.INTERATIVO);
    expect(evento.respostaId).toBe('confirmar_consulta');
  });

  it('preserva o referral do anuncio (fonte principal da ETP10)', () => {
    const referral = {
      source_type: 'ad',
      source_id: '120210000000000',
      headline: 'Implante com 20% off',
    };
    const evento = mensagemDe(
      comMensagem({ type: 'text', text: { body: 'Vi o anuncio' }, referral }),
    );

    expect(evento.referral).toEqual(referral);
  });

  it('guarda a mensagem citada quando o paciente usa "responder"', () => {
    const evento = mensagemDe(
      comMensagem({
        type: 'text',
        text: { body: 'sobre isso' },
        context: { id: 'wamid.ANTERIOR' },
      }),
    );

    expect(evento.contextoWaMessageId).toBe('wamid.ANTERIOR');
  });

  it('tipo desconhecido nao e descartado: entra como DESCONHECIDO', () => {
    const evento = mensagemDe(comMensagem({ type: 'inventado_pela_meta' }));

    expect(evento.tipoMensagem).toBe(TipoMensagem.DESCONHECIDO);
    expect(evento.chaveDedup).toBe('msg:wamid.TESTE1');
  });

  it('usa o momento da ingestao quando o timestamp nao serve', () => {
    const antes = Date.now();
    const evento = mensagemDe(
      comMensagem({ type: 'text', text: { body: 'x' }, timestamp: 'invalido' }),
    );

    expect(evento.enviadaEm.getTime()).toBeGreaterThanOrEqual(antes);
  });

  it('mensagem sem id ou sem telefone vira OUTRO em vez de sumir', () => {
    const eventos = extrairEventos(
      corpo({ messages: [{ type: 'text', text: { body: 'sem id' } }] }),
    );

    expect(eventos).toHaveLength(1);
    expect(eventos[0].tipo).toBe('OUTRO');
    expect(eventos[0].chaveDedup.startsWith('outro:messages:')).toBe(true);
  });

  it('achata varias mensagens e varias entradas em um POST', () => {
    const eventos = extrairEventos({
      entry: [
        {
          id: WABA_ID,
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: PHONE_NUMBER_ID },
                messages: [
                  { id: 'wamid.A', from: TELEFONE, type: 'text', text: { body: 'a' } },
                  { id: 'wamid.B', from: TELEFONE, type: 'text', text: { body: 'b' } },
                ],
              },
            },
          ],
        },
        {
          id: WABA_ID,
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: PHONE_NUMBER_ID },
                statuses: [
                  { id: 'wamid.C', status: 'delivered', recipient_id: TELEFONE },
                ],
              },
            },
          ],
        },
      ],
    });

    expect(eventos.map((evento) => evento.chaveDedup)).toEqual([
      'msg:wamid.A',
      'msg:wamid.B',
      'status:wamid.C:ENTREGUE',
    ]);
  });

  it('corpo vazio nao gera evento', () => {
    expect(extrairEventos({})).toEqual([]);
    expect(extrairEventos({ entry: [] })).toEqual([]);
  });
});

describe('extrairEventos: status de entrega', () => {
  function statusDe(status: Record<string, unknown>): EventoStatusMensagem {
    const evento = extrairEventos(corpo({ statuses: [status] }))[0];

    if (evento.tipo !== 'STATUS_MENSAGEM') {
      throw new Error(`esperava STATUS_MENSAGEM, veio ${evento.tipo}`);
    }

    return evento;
  }

  it('mapeia os quatro status da Cloud API', () => {
    const casos: [string, StatusEntrega][] = [
      ['sent', StatusEntrega.ENVIADA],
      ['delivered', StatusEntrega.ENTREGUE],
      ['read', StatusEntrega.LIDA],
      ['failed', StatusEntrega.FALHOU],
    ];

    for (const [meta, esperado] of casos) {
      const evento = statusDe({
        id: 'wamid.SAIU',
        status: meta,
        timestamp: TIMESTAMP,
        recipient_id: TELEFONE,
      });

      expect(evento.status).toBe(esperado);
      expect(evento.chaveDedup).toBe(`status:wamid.SAIU:${esperado}`);
      expect(evento.telefone).toBe(TELEFONE);
    }
  });

  it('extrai a mensagem de erro de uma falha de entrega', () => {
    const evento = statusDe({
      id: 'wamid.SAIU',
      status: 'failed',
      errors: [
        {
          code: 131047,
          title: 'Re-engagement message',
          error_data: { details: 'fora da janela de 24 horas' },
        },
      ],
    });

    expect(evento.erro).toBe('131047 - fora da janela de 24 horas');
  });

  it('status desconhecido vira OUTRO', () => {
    const eventos = extrairEventos(
      corpo({ statuses: [{ id: 'wamid.X', status: 'inventado' }] }),
    );

    expect(eventos[0].tipo).toBe('OUTRO');
  });

  it('notificacao sem mensagem nem status e registrada como OUTRO', () => {
    const eventos = extrairEventos({
      entry: [
        {
          id: WABA_ID,
          changes: [
            {
              field: 'account_update',
              value: { event: 'VERIFIED_ACCOUNT' },
            },
          ],
        },
      ],
    });

    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({
      tipo: 'OUTRO',
      campo: 'account_update',
      wabaId: WABA_ID,
    });
  });

  it('a mesma notificacao gera a mesma chave de dedup', () => {
    const gerar = () =>
      extrairEventos({
        entry: [
          {
            id: WABA_ID,
            changes: [{ field: 'account_alerts', value: { alerta: 'x' } }],
          },
        ],
      })[0].chaveDedup;

    expect(gerar()).toBe(gerar());
  });
});

describe('statusSubstituiveis', () => {
  it('permite avancar mas nao regredir', () => {
    expect(statusSubstituiveis(StatusEntrega.LIDA)).toEqual(
      expect.arrayContaining([
        StatusEntrega.PENDENTE,
        StatusEntrega.ENVIADA,
        StatusEntrega.ENTREGUE,
      ]),
    );
    // "sent" atrasado nao pode desmarcar uma mensagem ja entregue ou lida.
    expect(statusSubstituiveis(StatusEntrega.ENVIADA)).toEqual([
      StatusEntrega.PENDENTE,
    ]);
  });

  it('nunca toca em nota interna do sistema', () => {
    expect(statusSubstituiveis(StatusEntrega.FALHOU)).not.toContain(
      StatusEntrega.INTERNA,
    );
    expect(statusSubstituiveis(StatusEntrega.LIDA)).not.toContain(
      StatusEntrega.INTERNA,
    );
  });

  it('nunca sobrescreve uma falha, exceto por outra falha', () => {
    expect(statusSubstituiveis(StatusEntrega.LIDA)).not.toContain(
      StatusEntrega.FALHOU,
    );
    expect(statusSubstituiveis(StatusEntrega.FALHOU)).toContain(
      StatusEntrega.LIDA,
    );
  });
});

describe('extrairEventos: cobranca no status (Lote 1)', () => {
  const statusCom = (pricing: unknown) =>
    extrairEventos(
      corpo({
        statuses: [
          { id: 'wamid.C', status: 'sent', timestamp: TIMESTAMP, pricing },
        ],
      }),
    )[0] as EventoStatusMensagem;

  it('le categoria e billable do pricing', () => {
    expect(
      statusCom({
        billable: true,
        pricing_model: 'PMP',
        type: 'regular',
        category: 'Utility',
      }).cobranca,
    ).toEqual({ categoria: 'utility', cobrada: true });
  });

  it('guarda a mensagem gratuita como gratuita', () => {
    expect(
      statusCom({
        billable: false,
        pricing_model: 'PMP',
        type: 'free_entry_point',
        category: 'service',
      }).cobranca,
    ).toEqual({ categoria: 'service', cobrada: false });
  });

  it('sem pricing, ou com pricing incompleto, nao inventa cobranca', () => {
    expect(statusCom(undefined).cobranca).toBeUndefined();
    expect(statusCom({ category: 'marketing' }).cobranca).toBeUndefined();
    expect(statusCom({ billable: 'true', category: 'x' }).cobranca).toBeUndefined();
    expect(statusCom({ billable: true }).cobranca).toBeUndefined();
  });
});

/** Notificacao de template como a Meta manda: so WABA, sem numero. */
function notificacaoDeTemplate(
  field: string,
  valor: Record<string, unknown>,
  time = 1765000000,
): CorpoWebhookMeta {
  return {
    object: 'whatsapp_business_account',
    entry: [{ id: WABA_ID, time, changes: [{ field, value: valor }] }],
  };
}

function templateDe(corpoWebhook: CorpoWebhookMeta): EventoTemplate {
  const evento = extrairEventos(corpoWebhook)[0];

  if (evento.tipo !== 'TEMPLATE') {
    throw new Error(`esperava TEMPLATE, veio ${evento.tipo}`);
  }

  return evento;
}

describe('extrairEventos: templates (Lote 1)', () => {
  it('le a mudanca de status com nome, idioma, motivo e horario', () => {
    const evento = templateDe(
      notificacaoDeTemplate('message_template_status_update', {
        event: 'REJECTED',
        message_template_id: 987654321,
        message_template_name: 'lembrete_consulta',
        message_template_language: 'pt_BR',
        reason: 'INCORRECT_CATEGORY',
      }),
    );

    expect(evento).toMatchObject({
      tipo: 'TEMPLATE',
      campo: 'message_template_status_update',
      wabaId: WABA_ID,
      nomeTemplate: 'lembrete_consulta',
      idioma: 'pt_BR',
      metaTemplateId: '987654321',
      eventoMeta: 'REJECTED',
      motivo: 'INCORRECT_CATEGORY',
      ocorridoEm: 1765000000 * 1000,
    });
    // Sem numero: a ingestao resolve a clinica pela WABA.
    expect(evento.phoneNumberId).toBeUndefined();
  });

  it('descarta o "NONE" que a Meta manda quando nao ha motivo', () => {
    const evento = templateDe(
      notificacaoDeTemplate('message_template_status_update', {
        event: 'APPROVED',
        message_template_name: 'lembrete_consulta',
        reason: 'NONE',
      }),
    );

    expect(evento.motivo).toBeUndefined();
  });

  it('junta titulo e descricao que vem com a pausa', () => {
    const evento = templateDe(
      notificacaoDeTemplate('message_template_status_update', {
        event: 'PAUSED',
        message_template_name: 'pesquisa',
        other_info: {
          title: 'FIRST_PAUSE',
          description: 'Pausado por 3 horas por qualidade baixa',
        },
      }),
    );

    expect(evento.detalhe).toBe(
      'FIRST_PAUSE: Pausado por 3 horas por qualidade baixa',
    );
  });

  it('le a reclassificacao feita e o aviso antecipado', () => {
    const feita = templateDe(
      notificacaoDeTemplate('template_category_update', {
        message_template_name: 'retorno_falta',
        message_template_language: 'pt_BR',
        previous_category: 'UTILITY',
        new_category: 'MARKETING',
      }),
    );
    const aviso = templateDe(
      notificacaoDeTemplate('template_category_update', {
        message_template_name: 'retorno_falta',
        new_category: 'UTILITY',
        correct_category: 'MARKETING',
      }),
    );

    expect(feita).toMatchObject({
      categoriaAnterior: 'UTILITY',
      categoriaNova: 'MARKETING',
    });
    expect(feita.categoriaPrevista).toBeUndefined();
    expect(aviso).toMatchObject({
      categoriaNova: 'UTILITY',
      categoriaPrevista: 'MARKETING',
    });
  });

  it('a mesma notificacao reenviada gera a mesma chave', () => {
    const valor = { event: 'APPROVED', message_template_name: 'lembrete' };
    const gerar = () =>
      templateDe(notificacaoDeTemplate('message_template_status_update', valor))
        .chaveDedup;

    expect(gerar()).toBe(gerar());
  });

  it('a segunda aprovacao do mesmo template, em outro horario, nao vira duplicata', () => {
    const valor = { event: 'APPROVED', message_template_name: 'lembrete' };
    const primeira = templateDe(
      notificacaoDeTemplate(
        'message_template_status_update',
        valor,
        1765000000,
      ),
    );
    const segunda = templateDe(
      notificacaoDeTemplate(
        'message_template_status_update',
        valor,
        1765090000,
      ),
    );

    expect(primeira.chaveDedup).not.toBe(segunda.chaveDedup);
  });

  it('sem horario na notificacao usa o momento da ingestao', () => {
    const antes = Date.now();
    const evento = templateDe({
      entry: [
        {
          id: WABA_ID,
          changes: [
            {
              field: 'message_template_status_update',
              value: { event: 'APPROVED', message_template_name: 'lembrete' },
            },
          ],
        },
      ],
    });

    expect(evento.ocorridoEm).toBeGreaterThanOrEqual(antes);
  });

  it('notificacao de template sem nome fica como OUTRO, para auditoria', () => {
    const evento = extrairEventos(
      notificacaoDeTemplate('message_template_status_update', {
        event: 'APPROVED',
      }),
    )[0];

    expect(evento).toMatchObject({
      tipo: 'OUTRO',
      campo: 'message_template_status_update',
    });
  });

  it('atravessa a fila sem perder o horario', () => {
    const evento = templateDe(
      notificacaoDeTemplate('message_template_status_update', {
        event: 'APPROVED',
        message_template_name: 'lembrete',
      }),
    );
    const viaRedis = JSON.parse(JSON.stringify(serializarEvento(evento)));

    expect(viaRedis).toEqual(evento);
    expect(momentoDoEvento(viaRedis).getTime()).toBe(1765000000 * 1000);
  });
});

describe('serializarEvento', () => {
  it('converte as datas para ISO e volta', () => {
    const evento = mensagemDe(comMensagem({ type: 'text', text: { body: 'x' } }));
    const serializado = serializarEvento(evento);

    expect(typeof (serializado as { enviadaEm: string }).enviadaEm).toBe('string');
    expect(momentoDoEvento(serializado)).toEqual(evento.enviadaEm);
  });

  it('preserva o evento de status e sua data', () => {
    const evento = extrairEventos(
      corpo({
        statuses: [{ id: 'wamid.S', status: 'read', timestamp: TIMESTAMP }],
      }),
    )[0];
    const serializado = serializarEvento(evento);

    expect(momentoDoEvento(serializado).toISOString()).toBe(
      new Date(Number(TIMESTAMP) * 1000).toISOString(),
    );
  });
});
