/**
 * Verificacao ponta a ponta das telas do painel: conversas (ETP6), kanban do
 * funil (ETP7), agenda (ETP1) e os contadores das notificacoes (ETP13).
 *
 * Exercita pelas rotas HTTP o que as telas consomem: lista, historico, dados do
 * cliente, resposta ao paciente, marcacao de lida, movimentacao de cartao,
 * marcacao de consulta, registro de comparecimento e resumo de pendencias.
 * Apaga tudo no fim.
 *
 *   docker compose exec api npm run verifica:painel -w @whatsapp-agent/api
 */
import {
  PapelUsuario,
  PrismaClient,
  RemetenteMensagem,
  StatusConversa,
} from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { abrir } from './cripto';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const EXECUCAO = Date.now().toString(36);
const SENHA = 'painel-de-teste-12345';

const prisma = new PrismaClient();

let falhas = 0;
const ok = (mensagem: string): void => console.log(`  ok   ${mensagem}`);
const falha = (mensagem: string): void => {
  falhas += 1;
  console.error(`  FALHA ${mensagem}`);
};
const conferir = (condicao: boolean, mensagem: string): void =>
  condicao ? ok(mensagem) : falha(mensagem);

interface Sessao {
  token: string;
  id: string;
}

async function chamar<T>(
  sessao: Sessao,
  metodo: string,
  caminho: string,
  corpo?: unknown,
): Promise<{ status: number; corpo: T }> {
  const resposta = await fetch(`${BASE_URL}/api${caminho}`, {
    method: metodo,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessao.token}`,
    },
    ...(corpo ? { body: JSON.stringify(corpo) } : {}),
  });

  const texto = await resposta.text();

  return { status: resposta.status, corpo: (texto ? JSON.parse(texto) : {}) as T };
}

async function logar(email: string, senha: string): Promise<Sessao> {
  const resposta = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha }),
  });

  if (resposta.status !== 200) {
    throw new Error(`login de ${email} falhou com ${resposta.status}`);
  }

  const sessao = (await resposta.json()) as {
    accessToken: string;
    usuario: { id: string };
  };

  return { token: sessao.accessToken, id: sessao.usuario.id };
}

async function main(): Promise<void> {
  const clinica = await prisma.clinica.findFirstOrThrow();

  const emailAna = `painel-a-${EXECUCAO}@teste.local`;
  const emailBia = `painel-b-${EXECUCAO}@teste.local`;

  for (const [email, nome] of [
    [emailAna, 'Ana Painel'],
    [emailBia, 'Bia Painel'],
  ]) {
    await prisma.usuario.create({
      data: {
        clinicaId: clinica.id,
        nome,
        email,
        senhaHash: await bcrypt.hash(SENHA, 10),
        papel: PapelUsuario.ATENDENTE,
      },
    });
  }

  const ana = await logar(emailAna, SENHA);
  const bia = await logar(emailBia, SENHA);
  // O cadastro de dentista e da supervisao (ETP1/ETP4).
  const admin = await logar(
    process.env.SEED_ADMIN_EMAIL ?? 'admin@clinica.local',
    process.env.SEED_ADMIN_SENHA ?? 'admin12345',
  );

  // Conversa como a triagem deixaria: na fila, com historico do bot.
  const cliente = await prisma.cliente.create({
    data: {
      clinicaId: clinica.id,
      telefone: `5511930${EXECUCAO}`.slice(0, 13),
      nome: 'Paciente do Painel',
      idade: 38,
      origem: 'Facebook',
      tratamento: 'Implante',
    },
  });
  const conversa = await prisma.conversa.create({
    data: {
      clinicaId: clinica.id,
      clienteId: cliente.id,
      status: StatusConversa.AGUARDANDO,
      naoLidas: 2,
      ultimaMensagemEm: new Date(),
      ultimaMensagemClienteEm: new Date(),
    },
  });
  await prisma.mensagem.createMany({
    data: [
      {
        clinicaId: clinica.id,
        conversaId: conversa.id,
        remetente: RemetenteMensagem.CLIENTE,
        texto: 'Oi, queria saber sobre implante',
        enviadaEm: new Date(Date.now() - 3 * 60000),
      },
      {
        clinicaId: clinica.id,
        conversaId: conversa.id,
        remetente: RemetenteMensagem.BOT,
        texto: 'Olá! Vou te encaminhar para um atendente.',
        enviadaEm: new Date(Date.now() - 2 * 60000),
      },
    ],
  });

  console.log(`Verificando o painel da clinica "${clinica.nome}"\n`);

  console.log('lista (coluna da esquerda):');
  const lista = await chamar<{ conversaId: string; naoLidas: number; ultimaMensagem: string }[]>(
    ana,
    'GET',
    '/conversas',
  );
  const item = lista.corpo.find((c) => c.conversaId === conversa.id);
  conferir(item !== undefined, 'conversa aparece na lista');
  conferir(item?.naoLidas === 2, 'contador de nao lidas chega ao painel');
  conferir(
    item?.ultimaMensagem === 'Olá! Vou te encaminhar para um atendente.',
    'previa mostra a ultima mensagem',
  );

  const busca = await chamar<{ conversaId: string }[]>(
    ana,
    'GET',
    '/conversas?busca=Paciente do Painel',
  );
  conferir(
    busca.corpo.some((c) => c.conversaId === conversa.id),
    'busca por nome encontra a conversa',
  );

  const soMinhas = await chamar<{ conversaId: string }[]>(
    ana,
    'GET',
    '/conversas?apenasMinhas=true',
  );
  conferir(
    !soMinhas.corpo.some((c) => c.conversaId === conversa.id),
    'conversa sem dono nao aparece em "minhas"',
  );

  console.log('\nhistorico (coluna do centro):');
  const historico = await chamar<{ id: string; remetente: string; enviadaEm: string }[]>(
    ana,
    'GET',
    `/conversas/${conversa.id}/mensagens`,
  );
  conferir(historico.corpo.length === 2, 'historico traz as duas mensagens');
  conferir(
    historico.corpo[0].remetente === 'CLIENTE' &&
      historico.corpo[1].remetente === 'BOT',
    'mensagens vem em ordem cronologica',
  );

  console.log('\ndados do cliente (coluna da direita):');
  const detalhe = await chamar<{
    cliente: { telefone: string; origem: string; tratamento: string; idade: number };
    dentroDaJanela: boolean;
    dentista: unknown;
  }>(ana, 'GET', `/conversas/${conversa.id}`);
  conferir(
    detalhe.corpo.cliente.telefone === cliente.telefone &&
      detalhe.corpo.cliente.origem === 'Facebook' &&
      detalhe.corpo.cliente.tratamento === 'Implante' &&
      detalhe.corpo.cliente.idade === 38,
    'telefone, origem, tratamento e idade chegam ao painel',
  );
  conferir(
    detalhe.corpo.dentroDaJanela === true,
    'painel sabe que a janela de 24h esta aberta',
  );
  conferir(
    detalhe.corpo.dentista === null,
    'dentista fica vazio ate existir agendamento (Fase 10)',
  );

  console.log('\nresponder o paciente:');
  const semAssumir = await chamar(ana, 'POST', `/conversas/${conversa.id}/mensagens`, {
    texto: 'Bom dia!',
  });
  conferir(
    semAssumir.status === 403,
    `sem assumir a conversa nao da para responder (${semAssumir.status})`,
  );

  await chamar(ana, 'POST', `/fila/${conversa.id}/assumir`);

  const deOutro = await chamar(bia, 'POST', `/conversas/${conversa.id}/mensagens`, {
    texto: 'Posso responder?',
  });
  conferir(
    deOutro.status === 403,
    `outro atendente nao responde a conversa alheia (${deOutro.status})`,
  );

  const enviada = await chamar<{ waMessageId: string }>(
    ana,
    'POST',
    `/conversas/${conversa.id}/mensagens`,
    { texto: 'Bom dia! Sou a Ana, posso ajudar?' },
  );
  conferir(
    enviada.status === 201 && Boolean(enviada.corpo.waMessageId),
    'quem assumiu consegue responder',
  );

  const historicoDepois = await chamar<{ remetente: string; statusEntrega: string }[]>(
    ana,
    'GET',
    `/conversas/${conversa.id}/mensagens`,
  );
  const ultima = historicoDepois.corpo[historicoDepois.corpo.length - 1];
  conferir(
    ultima.remetente === 'ATENDENTE' && ultima.statusEntrega === 'ENVIADA',
    'resposta entra no historico como enviada pelo atendente',
  );
  conferir(
    historicoDepois.corpo.some((m) => m.remetente === 'SISTEMA'),
    'nota de sistema da fila aparece no historico (ETP8)',
  );

  console.log('\nnao lidas e anotacoes:');
  const lida = await chamar<{ naoLidas: number }>(
    ana,
    'POST',
    `/conversas/${conversa.id}/lida`,
  );
  conferir(lida.corpo.naoLidas === 0, 'abrir a conversa zera o contador');

  const anotado = await chamar<{ cliente: { observacoes: string; nome: string } }>(
    ana,
    'PATCH',
    `/conversas/${conversa.id}/cliente`,
    { nome: 'Paciente do Painel', observacoes: 'Prefere atendimento pela manhã' },
  );
  conferir(
    anotado.corpo.cliente.observacoes === 'Prefere atendimento pela manhã',
    'observacoes do atendente sao salvas',
  );

  const deBia = await chamar(bia, 'PATCH', `/conversas/${conversa.id}/cliente`, {
    observacoes: 'nao deveria salvar',
  });
  conferir(
    deBia.status === 403,
    `atendente que nao assumiu nao edita o cadastro (${deBia.status})`,
  );

  console.log('\nkanban do funil (ETP7):');
  const quadro = await chamar<
    { status: string; total: number; cartoes: { clienteId: string }[] }[]
  >(ana, 'GET', '/kanban');
  conferir(
    quadro.corpo.map((coluna) => coluna.status).join(',') ===
      'NOVO_LEAD,EM_ATENDIMENTO,ORCAMENTO,AGENDADO,CONCLUIDO,FALTOU,PERDIDO',
    'quadro devolve as sete colunas da ETP7 na ordem',
  );
  conferir(
    quadro.corpo
      .find((coluna) => coluna.status === 'NOVO_LEAD')
      ?.cartoes.some((cartao) => cartao.clienteId === cliente.id) === true,
    'lead novo aparece na primeira coluna',
  );

  const movido = await chamar<{ clienteId: string }>(
    ana,
    'PATCH',
    `/kanban/${cliente.id}`,
    { statusFunil: 'ORCAMENTO' },
  );
  conferir(movido.status === 200, `cartao movido de coluna (${movido.status})`);

  const quadroDepois = await chamar<
    { status: string; cartoes: { clienteId: string }[] }[]
  >(ana, 'GET', '/kanban');
  conferir(
    quadroDepois.corpo
      .find((coluna) => coluna.status === 'ORCAMENTO')
      ?.cartoes.some((cartao) => cartao.clienteId === cliente.id) === true,
    'cartao aparece na coluna de destino',
  );

  // O texto esta cifrado em repouso (ETP15), entao nem o filtro `contains` do
  // Postgres nem a leitura crua servem: buscamos as notas e abrimos aqui.
  const notasDoFunil = (
    await prisma.mensagem.findMany({
      where: { conversaId: conversa.id, remetente: 'SISTEMA' },
    })
  ).map((nota) => abrir(nota.texto));
  conferir(
    notasDoFunil.some((texto) => texto?.includes('Novos Leads → Orçamento')),
    'mudanca de coluna fica registrada no historico da conversa',
  );

  console.log('\norcamento e perda (Lote 2):');
  const comData = await chamar<{ retomarEm: string | null }>(
    ana,
    'PATCH',
    `/kanban/${cliente.id}`,
    { statusFunil: 'ORCAMENTO', retomarEm: '2030-01-15' },
  );
  conferir(
    comData.status === 200 && comData.corpo.retomarEm === '2030-01-15',
    `orcamento guarda o dia de retomar (${comData.status})`,
  );
  const dataTorta = await chamar(ana, 'PATCH', `/kanban/${cliente.id}`, {
    statusFunil: 'ORCAMENTO',
    retomarEm: '15/01/2030',
  });
  conferir(
    dataTorta.status === 400,
    `dia fora do formato AAAA-MM-DD e recusado (${dataTorta.status})`,
  );
  const semMotivo = await chamar(ana, 'PATCH', `/kanban/${cliente.id}`, {
    statusFunil: 'PERDIDO',
  });
  conferir(
    semMotivo.status === 400,
    `perda sem motivo e recusada (${semMotivo.status})`,
  );

  const statusInvalido = await chamar(ana, 'PATCH', `/kanban/${cliente.id}`, {
    statusFunil: 'INVENTADO',
  });
  conferir(
    statusInvalido.status === 400,
    `coluna inexistente e recusada (${statusInvalido.status})`,
  );

  console.log('\nagenda (ETP1):');
  const dentista = await chamar<{ id: string; nome: string }>(
    admin,
    'POST',
    '/dentistas',
    { nome: `Dra. Teste ${EXECUCAO}`, especialidade: 'Implantes' },
  );
  conferir(dentista.status === 201, 'supervisao cadastra dentista');

  const daAna = await chamar(ana, 'POST', '/dentistas', { nome: 'Nao pode' });
  conferir(
    daAna.status === 403,
    `atendente comum nao cadastra dentista (${daAna.status})`,
  );

  const amanha = new Date(Date.now() + 24 * 60 * 60 * 1000);
  amanha.setHours(10, 0, 0, 0);

  const consulta = await chamar<{ id: string; status: string }>(
    ana,
    'POST',
    '/agendamentos',
    {
      clienteId: cliente.id,
      conversaId: conversa.id,
      dentistaId: dentista.corpo.id,
      inicioEm: amanha.toISOString(),
      duracaoMinutos: 45,
      procedimento: 'Implante',
    },
  );
  conferir(consulta.status === 201, `consulta marcada (${consulta.status})`);

  const clienteAgendado = await prisma.cliente.findUnique({
    where: { id: cliente.id },
    select: { statusFunil: true },
  });
  conferir(
    clienteAgendado?.statusFunil === 'AGENDADO',
    `marcar consulta move o cliente para Agendado (veio ${clienteAgendado?.statusFunil})`,
  );

  const conflito = await chamar(ana, 'POST', '/agendamentos', {
    clienteId: cliente.id,
    dentistaId: dentista.corpo.id,
    inicioEm: new Date(amanha.getTime() + 15 * 60000).toISOString(),
  });
  conferir(
    conflito.status === 409,
    `horario sobreposto no mesmo dentista e recusado (${conflito.status})`,
  );

  const doDia = await chamar<{ id: string; dentista: { nome: string } }[]>(
    ana,
    'GET',
    `/agendamentos?de=${encodeURIComponent(
      new Date(amanha.getTime() - 3600000).toISOString(),
    )}&ate=${encodeURIComponent(new Date(amanha.getTime() + 3600000).toISOString())}`,
  );
  conferir(
    doDia.corpo.some((item) => item.id === consulta.corpo.id),
    'consulta aparece na agenda do periodo',
  );

  const detalheComDentista = await chamar<{ dentista: { nome: string } | null }>(
    ana,
    'GET',
    `/conversas/${conversa.id}`,
  );
  conferir(
    detalheComDentista.corpo.dentista?.nome === dentista.corpo.nome,
    'coluna direita do painel passa a mostrar o dentista (ETP6)',
  );

  const faltou = await chamar<{ status: string }>(
    ana,
    'POST',
    `/agendamentos/${consulta.corpo.id}/status`,
    { status: 'FALTOU' },
  );
  conferir(
    faltou.corpo.status === 'FALTOU',
    'falta registrada na consulta',
  );

  const clienteFaltou = await prisma.cliente.findUnique({
    where: { id: cliente.id },
    select: { statusFunil: true },
  });
  conferir(
    clienteFaltou?.statusFunil === 'FALTOU',
    'falta leva o cliente para a coluna Faltou (de onde a ETP14 parte)',
  );

  const remarcada = await chamar<{ status: string }>(
    ana,
    'PATCH',
    `/agendamentos/${consulta.corpo.id}`,
    { inicioEm: new Date(amanha.getTime() + 7 * 24 * 3600000).toISOString() },
  );
  conferir(
    remarcada.corpo.status === 'AGENDADO',
    'remarcar devolve a consulta para agendada (ETP1)',
  );

  const clienteRemarcado = await prisma.cliente.findUnique({
    where: { id: cliente.id },
    select: { statusFunil: true },
  });
  conferir(
    clienteRemarcado?.statusFunil === 'AGENDADO',
    'cliente volta para Agendado ao remarcar',
  );

  const notasDaAgenda = (
    await prisma.mensagem.findMany({
      where: { conversaId: conversa.id, remetente: 'SISTEMA' },
    })
  ).map((nota) => abrir(nota.texto));
  conferir(
    notasDaAgenda.some((texto) => texto?.includes('Consulta marcada para')) &&
      notasDaAgenda.some((texto) => texto?.includes('paciente faltou')) &&
      notasDaAgenda.some((texto) => texto?.includes('Consulta remarcada')),
    'marcacao, falta e remarcacao ficam no historico da conversa',
  );

  console.log('\nnotificacoes (ETP13):');
  const resumoAntes = await chamar<{
    naFila: number;
    minhasConversas: number;
    minhasNaoLidas: number;
    pendentes: number;
  }>(ana, 'GET', '/notificacoes/resumo');
  conferir(
    resumoAntes.corpo.minhasConversas >= 1,
    'conversa assumida conta em "minhas conversas"',
  );

  // Paciente novo entrando na fila: e o gatilho do aviso da ETP13.
  const clienteNaFila = await prisma.cliente.create({
    data: {
      clinicaId: clinica.id,
      telefone: `5511931${EXECUCAO}`.slice(0, 13),
      nome: 'Paciente na Fila',
      origem: 'Orgânico',
    },
  });
  const conversaNaFila = await prisma.conversa.create({
    data: {
      clinicaId: clinica.id,
      clienteId: clienteNaFila.id,
      status: StatusConversa.AGUARDANDO,
      naoLidas: 1,
      ultimaMensagemEm: new Date(),
      ultimaMensagemClienteEm: new Date(),
    },
  });

  const resumoDepois = await chamar<{
    naFila: number;
    minhasNaoLidas: number;
    pendentes: number;
  }>(ana, 'GET', '/notificacoes/resumo');
  conferir(
    resumoDepois.corpo.naFila === resumoAntes.corpo.naFila + 1,
    'paciente novo na fila aparece no contador',
  );
  conferir(
    resumoDepois.corpo.pendentes ===
      resumoDepois.corpo.naFila + resumoDepois.corpo.minhasNaoLidas,
    'pendentes = fila da clinica + nao lidas nas minhas conversas',
  );

  // Mensagem nova numa conversa que ja e da Ana: pendente para ela, nao para Bia.
  await prisma.conversa.update({
    where: { id: conversa.id },
    data: { naoLidas: 3 },
  });
  const resumoDaAna = await chamar<{ minhasNaoLidas: number }>(
    ana,
    'GET',
    '/notificacoes/resumo',
  );
  const resumoDaBia = await chamar<{ minhasNaoLidas: number; minhasConversas: number }>(
    bia,
    'GET',
    '/notificacoes/resumo',
  );
  conferir(
    resumoDaAna.corpo.minhasNaoLidas >= 3,
    'nao lidas da conversa assumida entram no contador de quem assumiu',
  );
  conferir(
    resumoDaBia.corpo.minhasNaoLidas === 0 &&
      resumoDaBia.corpo.minhasConversas === 0,
    'conversa de outro atendente nao vira pendencia minha',
  );

  const sugerida = await chamar<{ sugeridasParaMim: number }>(
    bia,
    'GET',
    '/notificacoes/resumo',
  );
  await prisma.conversa.update({
    where: { id: conversaNaFila.id },
    data: { atendenteSugeridoId: bia.id, sugeridoEm: new Date() },
  });
  const comSugestao = await chamar<{ sugeridasParaMim: number }>(
    bia,
    'GET',
    '/notificacoes/resumo',
  );
  conferir(
    comSugestao.corpo.sugeridasParaMim === sugerida.corpo.sugeridasParaMim + 1,
    'sugestao da distribuicao automatica aparece para quem foi sugerido (ETP9)',
  );

  const emailDentista = `painel-d-${EXECUCAO}@teste.local`;
  await prisma.usuario.create({
    data: {
      clinicaId: clinica.id,
      nome: 'Dentista Painel',
      email: emailDentista,
      senhaHash: await bcrypt.hash(SENHA, 10),
      papel: PapelUsuario.DENTISTA,
    },
  });
  const sessaoDentista = await logar(emailDentista, SENHA);
  const negado = await chamar(sessaoDentista, 'GET', '/notificacoes/resumo');
  conferir(
    negado.status === 403,
    `dentista nao recebe contador de atendimento (${negado.status})`,
  );

  await prisma.cliente.delete({ where: { id: clienteNaFila.id } });

  console.log('\nlimpeza:');
  await prisma.cliente.delete({ where: { id: cliente.id } });
  await prisma.dentista.deleteMany({
    where: { nome: { contains: EXECUCAO } },
  });
  await prisma.usuario.deleteMany({
    where: { email: { contains: `-${EXECUCAO}@teste.local` } },
  });
  conferir(
    (await prisma.conversa.count({ where: { id: conversa.id } })) === 0,
    'dados de teste removidos',
  );
}

main()
  .catch((erro) => {
    console.error(erro);
    falhas += 1;
  })
  .finally(async () => {
    await prisma.usuario
      .deleteMany({ where: { email: { contains: `-${EXECUCAO}@teste.local` } } })
      .catch(() => undefined);
    await prisma.$disconnect();

    console.log(
      falhas === 0
        ? '\nPainel de conversas verificado.'
        : `\n${falhas} verificacao(oes) falharam.`,
    );
    process.exit(falhas === 0 ? 0 : 1);
  });
