/**
 * Simulador do webhook da Meta (ETP5).
 *
 * Reproduz o que a Cloud API manda — mensagem de texto com `referral`, imagem,
 * resposta de botao, callbacks de entrega/leitura, reenvio duplicado — assinando
 * cada POST com o mesmo `META_APP_SECRET` da API, e depois confere no banco o que
 * a ingestao gravou.
 *
 * A Evolution API foi descartada na ETP2 inclusive para teste, e o numero real da
 * Meta ainda nao existe; este script e o substituto honesto: exercita o caminho
 * completo (HTTP assinado -> fila -> worker -> banco -> socket) sem numero real.
 *
 *   docker compose exec api npm run simula:webhook -w @whatsapp-agent/api
 */
import { PrismaClient, StatusEntrega } from '@prisma/client';
import { assinarPayload, HEADER_ASSINATURA } from '../src/whatsapp/assinatura';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const APP_SECRET = process.env.META_APP_SECRET ?? '';
const VERIFY_TOKEN = process.env.META_VERIFY_TOKEN ?? '';
const URL_WEBHOOK = `${BASE_URL}/api/webhooks/whatsapp`;

/** Sufixo por execucao: mantem os ids unicos e a limpeza precisa. */
const EXECUCAO = Date.now().toString(36);
const TELEFONE = '5511987650000';
const WAMID_TEXTO = `wamid.SIM-TEXTO-${EXECUCAO}`;
const WAMID_IMAGEM = `wamid.SIM-IMAGEM-${EXECUCAO}`;
const WAMID_BOTAO = `wamid.SIM-BOTAO-${EXECUCAO}`;
const WAMID_ENVIADA = `wamid.SIM-SAIDA-${EXECUCAO}`;

const prisma = new PrismaClient();

let falhas = 0;
const ok = (mensagem: string): void => console.log(`  ok   ${mensagem}`);
const falha = (mensagem: string): void => {
  falhas += 1;
  console.error(`  FALHA ${mensagem}`);
};
const conferir = (condicao: boolean, mensagem: string): void =>
  condicao ? ok(mensagem) : falha(mensagem);

interface ResumoIngestao {
  enfileirados: number;
  duplicados: number;
  ignorados: number;
}

function envelope(
  phoneNumberId: string,
  valor: Record<string, unknown>,
): Record<string, unknown> {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '111111111111111',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '551140028922',
                phone_number_id: phoneNumberId,
              },
              ...valor,
            },
          },
        ],
      },
    ],
  };
}

function mensagens(
  phoneNumberId: string,
  ...lista: Record<string, unknown>[]
): Record<string, unknown> {
  return envelope(phoneNumberId, {
    contacts: [{ wa_id: TELEFONE, profile: { name: 'Paciente Simulado' } }],
    messages: lista,
  });
}

const agora = () => Math.floor(Date.now() / 1000).toString();

async function postar(
  corpo: unknown,
  opcoes: { assinar?: boolean; assinaturaErrada?: boolean } = {},
): Promise<{ status: number; corpo: ResumoIngestao | string }> {
  const bruto = JSON.stringify(corpo);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (opcoes.assinaturaErrada) {
    headers[HEADER_ASSINATURA] = assinarPayload(bruto, 'segredo-errado');
  } else if (opcoes.assinar !== false) {
    headers[HEADER_ASSINATURA] = assinarPayload(bruto, APP_SECRET);
  }

  const resposta = await fetch(URL_WEBHOOK, {
    method: 'POST',
    headers,
    body: bruto,
  });

  const texto = await resposta.text();

  try {
    return { status: resposta.status, corpo: JSON.parse(texto) };
  } catch {
    return { status: resposta.status, corpo: texto };
  }
}

/** O worker e assincrono: espera o evento aparecer no banco. */
async function esperarEvento(
  chaveDedup: string,
  tentativas = 40,
): Promise<{ processadoEm: Date | null; tipo: string } | null> {
  for (let tentativa = 0; tentativa < tentativas; tentativa += 1) {
    const evento = await prisma.webhookEvento.findUnique({
      where: { chaveDedup },
      select: { tipo: true, processadoEm: true },
    });

    if (evento) {
      return evento;
    }

    await new Promise((resolver) => setTimeout(resolver, 250));
  }

  return null;
}

async function statusDaMensagem(): Promise<StatusEntrega | undefined> {
  const mensagem = await prisma.mensagem.findUnique({
    where: { waMessageId: WAMID_ENVIADA },
    select: { statusEntrega: true },
  });

  return mensagem?.statusEntrega;
}

async function esperarStatus(
  esperado: StatusEntrega,
  tentativas = 40,
): Promise<StatusEntrega | undefined> {
  for (let tentativa = 0; tentativa < tentativas; tentativa += 1) {
    const atual = await statusDaMensagem();

    if (atual === esperado) {
      return atual;
    }

    await new Promise((resolver) => setTimeout(resolver, 250));
  }

  return statusDaMensagem();
}

async function main(): Promise<void> {
  if (!APP_SECRET) {
    throw new Error(
      'META_APP_SECRET nao configurada — o simulador precisa do mesmo segredo da API',
    );
  }

  const clinica = await prisma.clinica.findFirst({
    where: { metaPhoneNumberId: { not: null } },
    select: { id: true, nome: true, metaPhoneNumberId: true },
  });

  if (!clinica?.metaPhoneNumberId) {
    throw new Error(
      'Nenhuma clinica com meta_phone_number_id — rode o seed com META_PHONE_NUMBER_ID definido',
    );
  }

  const phoneNumberId = clinica.metaPhoneNumberId;
  console.log(
    `Simulando webhook para "${clinica.nome}" (phone_number_id ${phoneNumberId})\n`,
  );

  console.log('handshake de verificacao:');
  const handshake = await fetch(
    `${URL_WEBHOOK}?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(
      VERIFY_TOKEN,
    )}&hub.challenge=desafio-123`,
  );
  conferir(
    handshake.status === 200 && (await handshake.text()) === 'desafio-123',
    'GET com verify token correto devolve o challenge',
  );

  const handshakeErrado = await fetch(
    `${URL_WEBHOOK}?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=x`,
  );
  conferir(
    handshakeErrado.status === 403,
    `GET com verify token errado e recusado (403, veio ${handshakeErrado.status})`,
  );

  console.log('\nassinatura:');
  const semAssinatura = await postar(mensagens(phoneNumberId), {
    assinar: false,
  });
  conferir(
    semAssinatura.status === 401,
    `POST sem assinatura recusado (401, veio ${semAssinatura.status})`,
  );

  const assinaturaErrada = await postar(mensagens(phoneNumberId), {
    assinaturaErrada: true,
  });
  conferir(
    assinaturaErrada.status === 401,
    `POST com assinatura de outro segredo recusado (401, veio ${assinaturaErrada.status})`,
  );

  console.log('\nmensagens recebidas:');
  const corpoTexto = mensagens(
    phoneNumberId,
    {
      id: WAMID_TEXTO,
      from: TELEFONE,
      timestamp: agora(),
      type: 'text',
      text: { body: 'Oi, vi o anuncio de implante' },
      referral: {
        source_type: 'ad',
        source_id: '120210000000000',
        headline: 'Implante com 20% off',
      },
    },
    {
      id: WAMID_IMAGEM,
      from: TELEFONE,
      timestamp: agora(),
      type: 'image',
      image: {
        id: '9876543210',
        mime_type: 'image/jpeg',
        sha256: 'abc123',
        caption: 'foto do meu dente',
      },
    },
    {
      id: WAMID_BOTAO,
      from: TELEFONE,
      timestamp: agora(),
      type: 'interactive',
      interactive: {
        type: 'button_reply',
        button_reply: { id: 'menu_agendar', title: 'Agendar consulta' },
      },
    },
  );

  const enviada = await postar(corpoTexto);
  const resumo = enviada.corpo as ResumoIngestao;
  conferir(
    enviada.status === 200 && resumo.enfileirados === 3,
    `POST assinado aceito e enfileirou 3 eventos (veio ${JSON.stringify(enviada.corpo)})`,
  );

  const eventoTexto = await esperarEvento(`msg:${WAMID_TEXTO}`);
  conferir(eventoTexto !== null, 'evento da mensagem de texto gravado');
  conferir(
    eventoTexto?.processadoEm === null,
    'mensagem recebida fica pendente para a Fase 5 (processado_em nulo)',
  );
  conferir(
    (await esperarEvento(`msg:${WAMID_IMAGEM}`)) !== null,
    'evento da imagem gravado',
  );
  conferir(
    (await esperarEvento(`msg:${WAMID_BOTAO}`)) !== null,
    'evento da resposta de botao gravado',
  );

  const guardado = await prisma.webhookEvento.findUnique({
    where: { chaveDedup: `msg:${WAMID_TEXTO}` },
    select: { payload: true, telefone: true },
  });
  const payload = guardado?.payload as {
    contato?: { profile?: { name?: string } };
    mensagem?: { referral?: { source_id?: string } };
  };
  conferir(
    guardado?.telefone === TELEFONE,
    'telefone do paciente registrado no evento',
  );
  conferir(
    payload?.contato?.profile?.name === 'Paciente Simulado',
    'nome de perfil preservado no payload (a Fase 5 depende dele)',
  );
  conferir(
    payload?.mensagem?.referral?.source_id === '120210000000000',
    'referral do anuncio preservado no payload (ETP10)',
  );

  console.log('\ndeduplicacao:');
  const reenvio = await postar(corpoTexto);
  const resumoReenvio = reenvio.corpo as ResumoIngestao;
  conferir(
    resumoReenvio.duplicados === 3 && resumoReenvio.enfileirados === 0,
    `reenvio do mesmo webhook nao gera novo job (veio ${JSON.stringify(reenvio.corpo)})`,
  );
  conferir(
    (await prisma.webhookEvento.count({
      where: { chaveDedup: `msg:${WAMID_TEXTO}` },
    })) === 1,
    'apenas um registro para a mensagem reenviada',
  );

  console.log('\nnumero desconhecido:');
  const outroNumero = await postar(
    mensagens('000000000000999', {
      id: `wamid.OUTRO-${EXECUCAO}`,
      from: TELEFONE,
      timestamp: agora(),
      type: 'text',
      text: { body: 'nao e desta clinica' },
    }),
  );
  const resumoOutro = outroNumero.corpo as ResumoIngestao;
  conferir(
    outroNumero.status === 200 && resumoOutro.ignorados === 1,
    `evento de phone_number_id desconhecido e descartado com 200 (veio ${JSON.stringify(outroNumero.corpo)})`,
  );

  console.log('\ncallbacks de entrega:');
  // Uma mensagem "nossa" precisa existir para o status ter onde ser aplicado.
  const cliente = await prisma.cliente.create({
    data: { clinicaId: clinica.id, telefone: TELEFONE, nome: 'Paciente Simulado' },
  });
  const conversa = await prisma.conversa.create({
    data: { clinicaId: clinica.id, clienteId: cliente.id },
  });
  await prisma.mensagem.create({
    data: {
      clinicaId: clinica.id,
      conversaId: conversa.id,
      remetente: 'ATENDENTE',
      texto: 'Bom dia! Podemos agendar?',
      waMessageId: WAMID_ENVIADA,
    },
  });

  const statusEntregue = envelope(phoneNumberId, {
    statuses: [
      {
        id: WAMID_ENVIADA,
        status: 'delivered',
        timestamp: agora(),
        recipient_id: TELEFONE,
      },
    ],
  });
  await postar(statusEntregue);
  conferir(
    (await esperarStatus(StatusEntrega.ENTREGUE)) === StatusEntrega.ENTREGUE,
    'callback "delivered" marcou a mensagem como ENTREGUE',
  );

  const eventoStatus = await esperarEvento(`status:${WAMID_ENVIADA}:ENTREGUE`);
  conferir(
    eventoStatus?.processadoEm !== null,
    'callback de status e concluido na ingestao (processado_em preenchido)',
  );

  // "sent" chegando depois de "delivered" nao pode fazer o status voltar.
  await postar(
    envelope(phoneNumberId, {
      statuses: [
        {
          id: WAMID_ENVIADA,
          status: 'sent',
          timestamp: agora(),
          recipient_id: TELEFONE,
        },
      ],
    }),
  );
  await esperarEvento(`status:${WAMID_ENVIADA}:ENVIADA`);
  conferir(
    (await statusDaMensagem()) === StatusEntrega.ENTREGUE,
    'callback atrasado "sent" nao regride o status ja entregue',
  );

  await postar(
    envelope(phoneNumberId, {
      statuses: [
        {
          id: WAMID_ENVIADA,
          status: 'read',
          timestamp: agora(),
          recipient_id: TELEFONE,
        },
      ],
    }),
  );
  conferir(
    (await esperarStatus(StatusEntrega.LIDA)) === StatusEntrega.LIDA,
    'callback "read" avanca o status para LIDA',
  );

  console.log('\nnotificacao avulsa:');
  await postar({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '111111111111111',
        changes: [
          {
            field: 'message_template_status_update',
            value: {
              event: 'APPROVED',
              message_template_name: `lembrete_consulta_${EXECUCAO}`,
              metadata: { phone_number_id: phoneNumberId },
            },
          },
        ],
      },
    ],
  });
  const avulsas = await prisma.webhookEvento.count({
    where: { tipo: 'OUTRO', payload: { path: ['event'], equals: 'APPROVED' } },
  });
  conferir(
    avulsas >= 1,
    'aprovacao de template registrada como evento OUTRO (auditoria)',
  );

  console.log('\nlimpeza:');
  // O cascade do cliente leva conversa e mensagem.
  await prisma.cliente.delete({ where: { id: cliente.id } });
  const apagados = await prisma.webhookEvento.deleteMany({
    where: {
      OR: [
        { chaveDedup: { contains: EXECUCAO } },
        { waMessageId: { contains: EXECUCAO } },
        // A chave de um evento OUTRO e um hash, entao a notificacao avulsa e
        // encontrada pelo nome do template que o proprio simulador gerou.
        {
          payload: {
            path: ['message_template_name'],
            equals: `lembrete_consulta_${EXECUCAO}`,
          },
        },
      ],
    },
  });
  conferir(apagados.count >= 7, `${apagados.count} eventos de teste removidos`);
  conferir(
    (await prisma.webhookEvento.count({
      where: {
        OR: [
          { chaveDedup: { contains: EXECUCAO } },
          { waMessageId: { contains: EXECUCAO } },
          {
            payload: {
              path: ['message_template_name'],
              equals: `lembrete_consulta_${EXECUCAO}`,
            },
          },
        ],
      },
    })) === 0,
    'nenhum residuo desta execucao ficou no banco',
  );
}

main()
  .catch((erro) => {
    console.error(erro);
    falhas += 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    console.log(
      falhas === 0
        ? '\nIngestao do webhook verificada.'
        : `\n${falhas} verificacao(oes) falharam.`,
    );
    process.exit(falhas === 0 ? 0 : 1);
  });
