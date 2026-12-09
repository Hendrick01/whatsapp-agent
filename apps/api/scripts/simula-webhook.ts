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
import { PrismaClient, StatusConversa, StatusEntrega } from '@prisma/client';
import { abrir, fechar } from './cripto';
import { assinarPayload, HEADER_ASSINATURA } from '../src/whatsapp/assinatura';
import { VERSAO_DO_CONSENTIMENTO } from '../src/atendimento/triagem.mensagens';
import { roteiroGuardado, roteiroPadrao } from '../src/roteiro/roteiro';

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
const TELEFONE_ORGANICO = '5511987650001';
const TELEFONE_UTM = '5511987650002';
const WAMID_ORGANICO = `wamid.SIM-ORGANICO-${EXECUCAO}`;
const WAMID_UTM = `wamid.SIM-UTM-${EXECUCAO}`;
const WAMID_SEGUNDA = `wamid.SIM-SEGUNDA-${EXECUCAO}`;
const ANUNCIO = `12021000000${EXECUCAO}`.slice(0, 15);
const TELEFONE_FORA = '5511987650003';
const WAMID_CONSENTIMENTO = `wamid.SIM-LGPD-${EXECUCAO}`;
const WAMID_IDADE = `wamid.SIM-IDADE-${EXECUCAO}`;
const WAMID_TEXTO_LIVRE = `wamid.SIM-LIVRE-${EXECUCAO}`;
const WAMID_ESCOLHA = `wamid.SIM-ESCOLHA-${EXECUCAO}`;
const WAMID_FORA = `wamid.SIM-FORA-${EXECUCAO}`;
const WAMID_FORA_ESCOLHA = `wamid.SIM-FORA-ESCOLHA-${EXECUCAO}`;
/** Lote 8: o mesmo telefone falando com duas empresas. */
const TELEFONE_DUAS = '5511987650009';
const WAMID_DUAS_A = `wamid.SIM-DUAS-A-${EXECUCAO}`;
const WAMID_DUAS_B = `wamid.SIM-DUAS-B-${EXECUCAO}`;

/** Toda mensagem que o "paciente" manda nesta execucao, para conferir a dedup. */
const WAMIDS_DO_PACIENTE = [
  WAMID_TEXTO,
  WAMID_IMAGEM,
  WAMID_BOTAO,
  WAMID_ORGANICO,
  WAMID_UTM,
  WAMID_SEGUNDA,
  WAMID_CONSENTIMENTO,
  WAMID_IDADE,
  WAMID_TEXTO_LIVRE,
  WAMID_ESCOLHA,
  WAMID_FORA,
  WAMID_FORA_ESCOLHA,
];

/** Horario que cobre o dia inteiro: deixa a simulacao independente da hora atual. */
const SEMPRE_ABERTO = Object.fromEntries(
  ['1', '2', '3', '4', '5', '6', '7'].map((dia) => [
    dia,
    [{ inicio: '00:00', fim: '23:59' }],
  ]),
);
/**
 * Horario que garante clinica fechada agora: uma janela curta em outro dia da
 * semana. Nao da para usar `{}` — o codigo trata horario vazio como "nao
 * configurado" e cai no padrao comercial, que pode estar aberto na hora do teste.
 */
function fechadoAgora(): Record<string, { inicio: string; fim: string }[]> {
  const diaDeHoje = Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: FUSO_DA_SIMULACAO,
      weekday: 'short',
    })
      .format(new Date())
      .replace(/Mon|Tue|Wed|Thu|Fri|Sat|Sun/, (dia) =>
        String(
          { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[
            dia as 'Mon'
          ],
        ),
      ),
  );
  const outroDia = (diaDeHoje % 7) + 1;

  return { [String(outroDia)]: [{ inicio: '08:00', fim: '09:00' }] };
}

const FUSO_DA_SIMULACAO = 'America/Sao_Paulo';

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
  const telefone = (lista[0]?.from as string) ?? TELEFONE;

  return envelope(phoneNumberId, {
    contacts: [{ wa_id: telefone, profile: { name: 'Paciente Simulado' } }],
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

/** O worker e assincrono: espera a mensagem virar dado de dominio. */
async function esperarMensagem(waMessageId: string, tentativas = 40) {
  for (let tentativa = 0; tentativa < tentativas; tentativa += 1) {
    const mensagem = await prisma.mensagem.findUnique({
      where: { waMessageId },
      include: {
        conversa: {
          include: {
            cliente: { include: { campanha: true } },
            campanha: true,
          },
        },
      },
    });

    if (mensagem) {
      return mensagem;
    }

    await new Promise((resolver) => setTimeout(resolver, 250));
  }

  return null;
}

async function conversaDaMensagem(waMessageId: string) {
  const mensagem = await esperarMensagem(waMessageId);

  if (!mensagem) {
    return null;
  }

  return prisma.conversa.findUnique({
    where: { id: mensagem.conversaId },
    include: { cliente: true },
  });
}

/** Espera o bot responder: conta as mensagens que sairam daqui na conversa. */
async function esperarRespostaDoBot(
  conversaId: string,
  minimo: number,
  tentativas = 40,
) {
  for (let tentativa = 0; tentativa < tentativas; tentativa += 1) {
    const mensagens = await prisma.mensagem.findMany({
      where: { conversaId, remetente: 'BOT' },
      orderBy: { criadoEm: 'asc' },
    });

    if (mensagens.length >= minimo) {
      return mensagens;
    }

    await new Promise((resolver) => setTimeout(resolver, 250));
  }

  return prisma.mensagem.findMany({
    where: { conversaId, remetente: 'BOT' },
    orderBy: { criadoEm: 'asc' },
  });
}

async function esperarEtapa(conversaId: string, etapa: string, tentativas = 40) {
  for (let tentativa = 0; tentativa < tentativas; tentativa += 1) {
    const conversa = await prisma.conversa.findUnique({
      where: { id: conversaId },
      include: { cliente: true },
    });

    if (conversa?.etapaBot === etapa) {
      return conversa;
    }

    await new Promise((resolver) => setTimeout(resolver, 250));
  }

  return prisma.conversa.findUnique({
    where: { id: conversaId },
    include: { cliente: true },
  });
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
    select: {
      id: true,
      nome: true,
      metaPhoneNumberId: true,
      horarioAtendimento: true,
      modeloDoRoteiro: true,
    },
  });

  if (!clinica?.metaPhoneNumberId) {
    throw new Error(
      'Nenhuma clinica com meta_phone_number_id — rode o seed com META_PHONE_NUMBER_ID definido',
    );
  }

  const phoneNumberId = clinica.metaPhoneNumberId;

  // O roteiro desta empresa (Lote 7): o modelo dela, ou a versao editada no
  // painel, decide se ha pergunta da idade e qual e a lista.
  const versaoDoRoteiro = await prisma.roteiroVersao.findFirst({
    where: { clinicaId: clinica.id },
    orderBy: { numero: 'desc' },
    select: { conteudo: true },
  });
  const roteiro = versaoDoRoteiro
    ? roteiroGuardado(versaoDoRoteiro.conteudo, clinica.modeloDoRoteiro)
    : roteiroPadrao(clinica.modeloDoRoteiro);
  const escolha = roteiro.servicos[0];
  console.log(
    `Simulando webhook para "${clinica.nome}" (phone_number_id ${phoneNumberId})\n`,
  );

  // A triagem depende do horario comercial (ETP11). Fixamos 24h durante a
  // simulacao e devolvemos a configuracao original no fim, para o resultado nao
  // depender da hora em que o script roda.
  const horarioOriginal = clinica.horarioAtendimento;
  await prisma.clinica.update({
    where: { id: clinica.id },
    data: { horarioAtendimento: SEMPRE_ABERTO },
  });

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
        source_id: ANUNCIO,
        source_url: 'https://fb.me/simulado',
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
    payload?.mensagem?.referral?.source_id === ANUNCIO,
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

  console.log('\nidentificacao do lead (Fase 5):');
  const mensagemTexto = await esperarMensagem(WAMID_TEXTO);
  conferir(mensagemTexto !== null, 'mensagem virou registro de dominio');
  conferir(
    mensagemTexto?.conversa.cliente.telefone === TELEFONE,
    'cliente criado com o telefone do remetente',
  );
  conferir(
    abrir(mensagemTexto?.conversa.cliente.nome) === 'Paciente Simulado',
    'nome do perfil do WhatsApp virou nome do cliente',
  );
  conferir(
    mensagemTexto?.conversa.status === StatusConversa.BOT,
    `lead novo vai para a triagem do bot (veio ${mensagemTexto?.conversa.status})`,
  );
  conferir(
    mensagemTexto?.remetente === 'CLIENTE',
    'mensagem registrada como enviada pelo cliente',
  );
  conferir(
    mensagemTexto?.conversa.ultimaMensagemClienteEm !== null,
    'janela de 24h aberta pela mensagem do cliente (ETP2)',
  );
  conferir(
    (await esperarEvento(`msg:${WAMID_TEXTO}`))?.processadoEm !== null,
    'evento concluido pela identificacao (processado_em preenchido)',
  );

  console.log('\natribuicao de origem (ETP10):');
  conferir(
    mensagemTexto?.conversa.cliente.origem === 'Facebook',
    `origem do lead pago veio do referral (veio ${mensagemTexto?.conversa.cliente.origem})`,
  );
  conferir(
    mensagemTexto?.conversa.cliente.campanha?.metaAnuncioId === ANUNCIO,
    'campanha criada automaticamente e amarrada ao anuncio',
  );
  conferir(
    mensagemTexto?.conversa.cliente.campanha?.nome === 'Implante com 20% off',
    `campanha nomeada pelo titulo do anuncio (veio ${mensagemTexto?.conversa.cliente.campanha?.nome})`,
  );
  conferir(
    mensagemTexto?.conversa.campanhaId ===
      mensagemTexto?.conversa.cliente.campanhaId,
    'conversa e cliente apontam para a mesma campanha nesta entrada',
  );

  const midia = await esperarMensagem(WAMID_IMAGEM);
  conferir(
    midia?.arquivoId === '9876543210' && midia?.arquivoMime === 'image/jpeg',
    'metadados da midia guardados na mensagem',
  );
  conferir(
    midia?.conversaId === mensagemTexto?.conversaId,
    'as tres mensagens do mesmo paciente ficaram na mesma conversa',
  );

  console.log('\nlead organico e UTM:');
  await postar(
    mensagens(phoneNumberId, {
      id: WAMID_ORGANICO,
      from: TELEFONE_ORGANICO,
      timestamp: agora(),
      type: 'text',
      text: { body: 'Bom dia, queria marcar uma limpeza' },
    }),
  );
  const organica = await esperarMensagem(WAMID_ORGANICO);
  conferir(
    organica?.conversa.cliente.origem === 'Orgânico',
    `lead sem parametro recebe o rotulo "Orgânico" (veio ${organica?.conversa.cliente.origem})`,
  );
  conferir(
    organica?.conversa.cliente.campanha?.nome === 'Orgânico',
    'lead organico ligado a campanha "Orgânico" do seed',
  );

  await postar(
    mensagens(phoneNumberId, {
      id: WAMID_UTM,
      from: TELEFONE_UTM,
      timestamp: agora(),
      type: 'text',
      text: { body: `utm_source=google&utm_medium=cpc&utm_campaign=clareamento_${EXECUCAO}` },
    }),
  );
  const porUtm = await esperarMensagem(WAMID_UTM);
  conferir(
    porUtm?.conversa.cliente.origem === 'Google',
    `UTM define o canal quando nao ha referral (veio ${porUtm?.conversa.cliente.origem})`,
  );
  conferir(
    porUtm?.conversa.cliente.campanha?.utmCampaign === `clareamento_${EXECUCAO}`,
    'campanha criada a partir do utm_campaign',
  );

  console.log('\nconsentimento LGPD (ETP15):');
  // Desde a Fase 14 o bot pede o aceite antes de qualquer pergunta: sem ele nao
  // ha coleta de dado nenhum.
  const pedindoAceite = await esperarEtapa(
    mensagemTexto!.conversaId,
    'AGUARDANDO_CONSENTIMENTO',
  );
  conferir(
    pedindoAceite?.etapaBot === 'AGUARDANDO_CONSENTIMENTO',
    `bot pede o consentimento antes de coletar dados (etapa ${pedindoAceite?.etapaBot})`,
  );
  conferir(
    pedindoAceite?.cliente.idade === null,
    'nenhum dado foi coletado antes do aceite',
  );

  await postar(
    mensagens(phoneNumberId, {
      id: WAMID_CONSENTIMENTO,
      from: TELEFONE,
      timestamp: agora(),
      type: 'interactive',
      interactive: {
        type: 'button_reply',
        button_reply: { id: 'lgpd_aceito', title: 'Aceito' },
      },
    }),
  );

  console.log(
    `\ntriagem do bot (ETP11), modelo ${clinica.modeloDoRoteiro}${
      roteiro.perguntarIdade ? ' com' : ' sem'
    } a pergunta da idade:`,
  );
  const etapaAposAceite = roteiro.perguntarIdade
    ? 'AGUARDANDO_IDADE'
    : 'AGUARDANDO_TRATAMENTO';
  const conversaBot = await esperarEtapa(
    mensagemTexto!.conversaId,
    etapaAposAceite,
  );
  conferir(
    conversaBot?.etapaBot === etapaAposAceite,
    roteiro.perguntarIdade
      ? `bot saudou e pediu a idade (etapa ${conversaBot?.etapaBot})`
      : `bot saudou e foi direto para a lista (etapa ${conversaBot?.etapaBot})`,
  );
  conferir(
    conversaBot?.cliente.consentimentoEm !== null,
    'aceite registrado com data, como a LGPD exige',
  );
  conferir(
    conversaBot?.cliente.consentimentoVersao === VERSAO_DO_CONSENTIMENTO,
    `aceite grava a versao do texto (veio ${conversaBot?.cliente.consentimentoVersao}, Lote 7)`,
  );

  const respostasIniciais = await esperarRespostaDoBot(
    mensagemTexto!.conversaId,
    2,
  );
  conferir(
    respostasIniciais.length >= 2,
    `bot respondeu no historico da conversa (${respostasIniciais.length} mensagem(ns))`,
  );
  conferir(
    abrir(respostasIniciais[0]?.texto)?.includes(clinica.nome) === true,
    'saudacao identifica a clinica',
  );
  conferir(
    respostasIniciais.every(
      (mensagem) => mensagem.statusEntrega === StatusEntrega.ENVIADA,
    ),
    'mensagens do bot ficam registradas como ENVIADA',
  );
  conferir(
    respostasIniciais.every((mensagem) => mensagem.waMessageId !== null),
    'cada envio guarda o id devolvido pela Cloud API',
  );

  if (roteiro.perguntarIdade) {
    await postar(
      mensagens(phoneNumberId, {
        id: WAMID_IDADE,
        from: TELEFONE,
        timestamp: agora(),
        type: 'text',
        text: { body: 'tenho 41 anos' },
      }),
    );
    const comIdade = await esperarEtapa(
      mensagemTexto!.conversaId,
      'AGUARDANDO_TRATAMENTO',
    );
    conferir(comIdade?.cliente.idade === 41, 'idade informada foi registrada');
    conferir(
      comIdade?.etapaBot === 'AGUARDANDO_TRATAMENTO',
      'bot avancou para a lista de servicos',
    );
  } else {
    conferir(
      conversaBot?.cliente.idade === null,
      'sem a pergunta, a idade fica em branco',
    );
  }

  const comLista = await prisma.mensagem.findFirst({
    where: { conversaId: mensagemTexto!.conversaId, remetente: 'BOT', tipo: 'INTERATIVO' },
  });
  conferir(
    comLista !== null,
    'lista de servicos enviada como mensagem interativa (ETP11)',
  );

  await postar(
    mensagens(phoneNumberId, {
      id: WAMID_TEXTO_LIVRE,
      from: TELEFONE,
      timestamp: agora(),
      type: 'text',
      text: { body: 'ainda nao sei direito' },
    }),
  );
  await new Promise((resolver) => setTimeout(resolver, 1500));
  const aposTextoLivre = await prisma.conversa.findUnique({
    where: { id: mensagemTexto!.conversaId },
    include: { cliente: true },
  });
  conferir(
    aposTextoLivre?.cliente.tratamento === null &&
      aposTextoLivre?.etapaBot === 'AGUARDANDO_TRATAMENTO',
    'texto livre nao e aceito como escolha de servico',
  );
  conferir(
    (aposTextoLivre?.tentativasBot ?? 0) > 0,
    'tentativa invalida foi contabilizada',
  );

  await postar(
    mensagens(phoneNumberId, {
      id: WAMID_ESCOLHA,
      from: TELEFONE,
      timestamp: agora(),
      type: 'interactive',
      interactive: {
        type: 'list_reply',
        list_reply: { id: escolha.id, title: escolha.titulo },
      },
    }),
  );
  const aposEscolha = await esperarEtapa(mensagemTexto!.conversaId, 'CONCLUIDA');
  conferir(
    abrir(aposEscolha?.cliente.tratamento) === escolha.titulo,
    `escolha da lista virou tratamento (veio ${abrir(aposEscolha?.cliente.tratamento)})`,
  );
  conferir(
    aposEscolha?.status === StatusConversa.AGUARDANDO,
    `bot escalou para a fila humana (status ${aposEscolha?.status})`,
  );
  conferir(
    aposEscolha?.tentativasBot === 0,
    'contador de tentativas zerado no handoff',
  );

  console.log('\nfora do horario: triagem e fila para a abertura (Lote 5):');
  await prisma.clinica.update({
    where: { id: clinica.id },
    data: { horarioAtendimento: fechadoAgora() },
  });

  await postar(
    mensagens(phoneNumberId, {
      id: WAMID_FORA,
      from: TELEFONE_FORA,
      timestamp: agora(),
      type: 'text',
      text: { body: 'boa noite, queria um horario' },
    }),
  );
  const foraDoHorario = await conversaDaMensagem(WAMID_FORA);
  conferir(
    foraDoHorario?.status === StatusConversa.BOT,
    `fora do horario o bot faz a triagem (status ${foraDoHorario?.status})`,
  );
  conferir(
    foraDoHorario?.etapaBot === 'AGUARDANDO_CONSENTIMENTO',
    'a triagem comeca pelo consentimento, como no horario',
  );
  const aberturaDaNoite = await prisma.mensagem.findFirst({
    where: { conversaId: foraDoHorario!.id, remetente: 'BOT' },
  });
  conferir(
    abrir(aberturaDaNoite?.texto)?.includes('fechado') === false,
    'o bot nao encerra nem pede para escrever de novo',
  );

  // Atalho ate a lista de servicos: consentimento, nome e idade ja tem o
  // caminho deles exercido acima, no horario.
  await prisma.cliente.update({
    where: { id: foraDoHorario!.cliente.id },
    data: { consentimentoEm: new Date(), nome: fechar('Joana'), idade: 41 },
  });
  await prisma.conversa.update({
    where: { id: foraDoHorario!.id },
    data: { etapaBot: 'AGUARDANDO_TRATAMENTO', tentativasBot: 0 },
  });
  await postar(
    mensagens(phoneNumberId, {
      id: WAMID_FORA_ESCOLHA,
      from: TELEFONE_FORA,
      timestamp: agora(),
      type: 'interactive',
      interactive: {
        type: 'list_reply',
        list_reply: { id: escolha.id, title: escolha.titulo },
      },
    }),
  );
  const filaDaNoite = await esperarEtapa(foraDoHorario!.id, 'CONCLUIDA');
  conferir(
    filaDaNoite?.status === StatusConversa.AGUARDANDO,
    `terminada a triagem, a conversa espera na fila (status ${filaDaNoite?.status})`,
  );
  const passagemDaNoite = await prisma.mensagem.findFirst({
    where: { conversaId: foraDoHorario!.id, remetente: 'BOT' },
    orderBy: { enviadaEm: 'desc' },
  });
  conferir(
    abrir(passagemDaNoite?.texto)?.includes('fechado agora') === true,
    'a passagem para a fila diz que a clinica esta fechada e quando volta',
  );

  await prisma.clinica.update({
    where: { id: clinica.id },
    data: { horarioAtendimento: SEMPRE_ABERTO },
  });

  console.log('\npaciente recorrente (ETP1):');
  await prisma.cliente.update({
    where: { id: organica!.conversa.cliente.id },
    data: {
      tratamento: fechar('Limpeza'),
      // Desde a Fase 14 o consentimento (ETP15) faz parte do cadastro completo:
      // sem ele, ate o paciente conhecido volta ao bot so para aceitar.
      consentimentoEm: new Date(),
    },
  });
  await prisma.conversa.update({
    where: { id: organica!.conversaId },
    data: { status: StatusConversa.ENCERRADA, encerradaEm: new Date() },
  });

  await postar(
    mensagens(phoneNumberId, {
      id: WAMID_SEGUNDA,
      from: TELEFONE_ORGANICO,
      timestamp: agora(),
      type: 'text',
      text: { body: 'Oi, voltei para marcar retorno' },
    }),
  );
  const retorno = await esperarMensagem(WAMID_SEGUNDA);
  conferir(
    retorno?.conversa.cliente.id === organica?.conversa.cliente.id,
    'paciente reconhecido pelo telefone, sem cadastro duplicado',
  );
  conferir(
    retorno?.conversa.status === StatusConversa.AGUARDANDO,
    `recorrente com cadastro completo vai direto para a fila (veio ${retorno?.conversa.status})`,
  );
  conferir(
    retorno?.conversaId !== organica?.conversaId,
    'conversa encerrada nao e reaberta: a volta abre uma nova',
  );
  conferir(
    retorno?.conversa.etapaBot === 'NAO_INICIADA',
    'recorrente nao passa pelo bot: a etapa de triagem fica intocada',
  );
  conferir(
    retorno?.conversa.cliente.idade === null,
    'criterio de cadastro completo e nome + tratamento (idade nao bloqueia a fila)',
  );

  console.log('\nreentrega da Meta:');
  const naoLidasAntes = (
    await prisma.conversa.findUnique({
      where: { id: mensagemTexto!.conversaId },
      select: { naoLidas: true },
    })
  )?.naoLidas;
  await postar(corpoTexto);
  await new Promise((resolver) => setTimeout(resolver, 1500));
  const naoLidasDepois = (
    await prisma.conversa.findUnique({
      where: { id: mensagemTexto!.conversaId },
      select: { naoLidas: true },
    })
  )?.naoLidas;
  conferir(
    naoLidasAntes === naoLidasDepois,
    `reenvio nao incrementa o contador de nao lidas (${naoLidasAntes} -> ${naoLidasDepois})`,
  );
  // Sem a pergunta da idade (Lote 7), a resposta da idade nao e mandada.
  const enviadas = roteiro.perguntarIdade
    ? WAMIDS_DO_PACIENTE
    : WAMIDS_DO_PACIENTE.filter((id) => id !== WAMID_IDADE);
  const doPaciente = await prisma.mensagem.count({
    where: { waMessageId: { in: enviadas }, remetente: 'CLIENTE' },
  });
  conferir(
    doPaciente === enviadas.length,
    `uma mensagem por evento, sem duplicata (${doPaciente} de ${enviadas.length})`,
  );

  console.log('\ncallbacks de entrega:');
  // Uma mensagem "nossa" precisa existir para o status ter onde ser aplicado.
  const cliente = mensagemTexto!.conversa.cliente;
  await prisma.mensagem.create({
    data: {
      clinicaId: clinica.id,
      conversaId: mensagemTexto!.conversaId,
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
  // Desde o Lote 1 a notificacao de template tem tipo proprio, e o payload
  // guardado e `{ campo, valor }`.
  // A ingestao grava o evento em segundo plano: espera como os outros.
  let avulsas = 0;
  for (let tentativa = 0; tentativa < 40 && avulsas === 0; tentativa += 1) {
    avulsas = await prisma.webhookEvento.count({
      where: {
        tipo: 'TEMPLATE',
        payload: {
          path: ['valor', 'message_template_name'],
          equals: `lembrete_consulta_${EXECUCAO}`,
        },
      },
    });

    if (avulsas === 0) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  conferir(
    avulsas === 1,
    'aprovacao de template registrada como evento TEMPLATE (Lote 1)',
  );

  // Lote 8: uma segunda empresa, temporaria, com numero proprio. O mesmo
  // telefone fala com as duas; cada uma ganha o proprio cliente e a propria
  // conversa, e o bot de cada uma responde na dela. Por qual numero e com qual
  // token cada resposta sai e conferido pelo verifica:tenant, com o
  // MetaApiClient de verdade: aqui o envio pode estar simulado.
  console.log('\nduas empresas (Lote 8):');
  const numeroB = `9${Date.now()}`.slice(0, 15);
  const empresaB = await prisma.clinica.create({
    data: {
      nome: `Empresa B simulada ${EXECUCAO}`,
      slug: `simulada-b-${EXECUCAO}`,
      metaPhoneNumberId: numeroB,
      horarioAtendimento: SEMPRE_ABERTO,
    },
    select: { id: true },
  });

  const paraA = await postar(
    mensagens(phoneNumberId, {
      id: WAMID_DUAS_A,
      from: TELEFONE_DUAS,
      timestamp: agora(),
      type: 'text',
      text: { body: 'Oi, empresa A' },
    }),
  );
  const paraB = await postar(
    mensagens(numeroB, {
      id: WAMID_DUAS_B,
      from: TELEFONE_DUAS,
      timestamp: agora(),
      type: 'text',
      text: { body: 'Oi, empresa B' },
    }),
  );
  conferir(
    paraA.status === 200 && paraB.status === 200,
    `webhook aceita a mensagem para cada numero (${paraA.status}, ${paraB.status})`,
  );

  const conversaA = await conversaDaMensagem(WAMID_DUAS_A);
  const conversaB = await conversaDaMensagem(WAMID_DUAS_B);
  conferir(
    conversaA?.clinicaId === clinica.id,
    'a mensagem para o numero da empresa A ficou na empresa A',
  );
  conferir(
    conversaB?.clinicaId === empresaB.id,
    'a mensagem para o numero da empresa B ficou na empresa B',
  );
  conferir(
    !!conversaA && !!conversaB && conversaA.clienteId !== conversaB.clienteId,
    'o mesmo telefone vira um cliente em cada empresa',
  );

  const respostasA = conversaA
    ? await esperarRespostaDoBot(conversaA.id, 1)
    : [];
  const respostasB = conversaB
    ? await esperarRespostaDoBot(conversaB.id, 1)
    : [];
  conferir(
    respostasA.length >= 1 && respostasB.length >= 1,
    `o bot de cada empresa respondeu na conversa dela (${respostasA.length} e ${respostasB.length})`,
  );
  conferir(
    respostasB.length > 0 &&
      respostasB.every((resposta) => resposta.clinicaId === empresaB.id),
    'as respostas para a empresa B ficaram so na empresa B',
  );

  console.log('\nlimpeza:');
  // O cascade da empresa B leva o cliente, a conversa e as mensagens dela.
  await prisma.clinica.delete({ where: { id: empresaB.id } });
  if (conversaA) {
    await prisma.cliente.delete({ where: { id: conversaA.clienteId } });
  }
  // O cascade do cliente leva conversa e mensagem.
  await prisma.clinica.update({
    where: { id: clinica.id },
    data: { horarioAtendimento: horarioOriginal ?? undefined },
  });
  await prisma.cliente.deleteMany({
    where: {
      id: {
        in: [
          cliente.id,
          organica!.conversa.cliente.id,
          porUtm!.conversa.cliente.id,
          foraDoHorario!.cliente.id,
        ],
      },
    },
  });
  await prisma.campanha.deleteMany({
    where: {
      OR: [
        { metaAnuncioId: ANUNCIO },
        { utmCampaign: `clareamento_${EXECUCAO}` },
      ],
    },
  });
  const apagados = await prisma.webhookEvento.deleteMany({
    where: {
      OR: [
        { chaveDedup: { contains: EXECUCAO } },
        { waMessageId: { contains: EXECUCAO } },
        // A chave do evento de template e um hash, entao a notificacao avulsa
        // e encontrada pelo nome do template que o proprio simulador gerou.
        {
          payload: {
            path: ['valor', 'message_template_name'],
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
              path: ['valor', 'message_template_name'],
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
