/**
 * Verificacao ponta a ponta da fila multiatendente (ETP8/ETP9).
 *
 * Cria dois atendentes temporarios e uma conversa aguardando, e exercita pelas
 * rotas HTTP: assumir, conflito de claim, exclusividade, transferencia pela
 * supervisao, liberacao, auto-liberacao por inatividade e presenca. Apaga tudo no
 * fim.
 *
 *   docker compose exec api npm run verifica:fila -w @whatsapp-agent/api
 */
import { PapelUsuario, PrismaClient, StatusConversa } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { abrir } from './cripto';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const EXECUCAO = Date.now().toString(36);
const SENHA = 'fila-de-teste-12345';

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
  email: string;
  id: string;
}

async function chamar(
  sessao: Sessao,
  metodo: string,
  caminho: string,
  corpo?: unknown,
): Promise<{ status: number; corpo: Record<string, unknown> | unknown[] }> {
  const resposta = await fetch(`${BASE_URL}/api${caminho}`, {
    method: metodo,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessao.token}`,
    },
    ...(corpo ? { body: JSON.stringify(corpo) } : {}),
  });

  const texto = await resposta.text();

  return {
    status: resposta.status,
    corpo: texto ? JSON.parse(texto) : {},
  };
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
    usuario: { id: string; email: string };
  };

  return {
    token: sessao.accessToken,
    email: sessao.usuario.email,
    id: sessao.usuario.id,
  };
}

async function criarAtendente(
  clinicaId: string,
  sufixo: string,
): Promise<string> {
  const usuario = await prisma.usuario.create({
    data: {
      clinicaId,
      nome: `Atendente ${sufixo}`,
      email: `fila-${sufixo}-${EXECUCAO}@teste.local`,
      senhaHash: await bcrypt.hash(SENHA, 10),
      papel: PapelUsuario.ATENDENTE,
    },
  });

  return usuario.email;
}

async function conversaNoBanco(id: string) {
  return prisma.conversa.findUnique({ where: { id } });
}

async function main(): Promise<void> {
  const clinica = await prisma.clinica.findFirstOrThrow();
  const adminEmail = process.env.SEED_ADMIN_EMAIL ?? 'admin@clinica.local';
  const adminSenha = process.env.SEED_ADMIN_SENHA ?? 'admin12345';

  console.log(`Verificando a fila da clinica "${clinica.nome}"\n`);

  // A distribuicao da ETP9 escolhe entre TODOS os usuarios online da clinica, e
  // "assumir uma conversa marca o atendente online" (Fase 7) — entao qualquer
  // script rodado antes deste deixa o admin online e com carga zero, e ele
  // ganha a sugestao no lugar da Bia. Sem esta linha o resultado depende do que
  // rodou antes, que e o pior tipo de verificacao. Os atendentes de teste sao
  // criados online logo abaixo, e a presenca de quem ficou de fora e restaurada
  // no fim.
  const onlineAntes = await prisma.usuario.findMany({
    where: { clinicaId: clinica.id, online: true },
    select: { id: true },
  });
  await prisma.usuario.updateMany({
    where: { clinicaId: clinica.id },
    data: { online: false },
  });

  const emailA = await criarAtendente(clinica.id, 'a');
  const emailB = await criarAtendente(clinica.id, 'b');

  const admin = await logar(adminEmail, adminSenha);
  const ana = await logar(emailA, SENHA);
  const bia = await logar(emailB, SENHA);

  // Conversa aguardando atendimento, como a triagem deixaria.
  const cliente = await prisma.cliente.create({
    data: {
      clinicaId: clinica.id,
      telefone: `5511900${EXECUCAO}`.slice(0, 13),
      nome: 'Paciente da Fila',
      tratamento: 'Implante',
    },
  });
  const conversa = await prisma.conversa.create({
    data: {
      clinicaId: clinica.id,
      clienteId: cliente.id,
      status: StatusConversa.AGUARDANDO,
      ultimaMensagemEm: new Date(),
      ultimaMensagemClienteEm: new Date(),
      naoLidas: 1,
    },
  });

  console.log('presenca (ETP9):');
  const presenca = await chamar(ana, 'PUT', '/fila/presenca', { online: true });
  await chamar(bia, 'PUT', '/fila/presenca', { online: true });
  conferir(
    presenca.status === 200 &&
      (presenca.corpo as { online: boolean }).online === true,
    'atendente consegue se marcar como online',
  );

  console.log('\nfila:');
  const fila = await chamar(ana, 'GET', '/fila');
  const itens = fila.corpo as { conversaId: string; nome: string }[];
  conferir(
    itens.some((item) => item.conversaId === conversa.id),
    'conversa aguardando aparece na fila',
  );

  console.log('\nassumir e exclusividade (ETP8):');
  const assumida = await chamar(ana, 'POST', `/fila/${conversa.id}/assumir`);
  conferir(assumida.status === 201, `Ana assumiu a conversa (${assumida.status})`);

  const depoisDeAssumir = await conversaNoBanco(conversa.id);
  conferir(
    depoisDeAssumir?.status === StatusConversa.EM_ATENDIMENTO &&
      depoisDeAssumir.atendenteId === ana.id,
    'conversa registrada em atendimento com quem assumiu',
  );

  const conflito = await chamar(bia, 'POST', `/fila/${conversa.id}/assumir`);
  conferir(
    conflito.status === 409,
    `segundo atendente recebe conflito em vez de roubar a conversa (${conflito.status})`,
  );

  const filaDepois = await chamar(bia, 'GET', '/fila');
  conferir(
    !(filaDepois.corpo as { conversaId: string }[]).some(
      (item) => item.conversaId === conversa.id,
    ),
    'conversa assumida sai da fila',
  );

  const minhasDaAna = await chamar(ana, 'GET', '/fila/minhas');
  const minhas = minhasDaAna.corpo as { conversaId: string; minutosAteLiberar: number }[];
  conferir(
    minhas.some((item) => item.conversaId === conversa.id),
    'conversa aparece em "minhas conversas"',
  );
  conferir(
    (minhas.find((item) => item.conversaId === conversa.id)?.minutosAteLiberar ??
      0) > 0,
    'painel recebe o tempo restante do prazo de 15 minutos',
  );

  const minhasDaBia = await chamar(bia, 'GET', '/fila/minhas');
  conferir(
    (minhasDaBia.corpo as unknown[]).length === 0,
    'conversa de outro atendente nao aparece para Bia',
  );

  console.log('\ntransferencia (ETP8):');
  const tentativaDaAna = await chamar(
    ana,
    'POST',
    `/fila/${conversa.id}/transferir`,
    { paraUsuarioId: bia.id },
  );
  conferir(
    tentativaDaAna.status === 403,
    `atendente comum nao transfere (${tentativaDaAna.status})`,
  );

  const transferida = await chamar(
    admin,
    'POST',
    `/fila/${conversa.id}/transferir`,
    { paraUsuarioId: bia.id },
  );
  conferir(transferida.status === 201, 'supervisao transfere a conversa');

  const depoisDaTransferencia = await conversaNoBanco(conversa.id);
  conferir(
    depoisDaTransferencia?.atendenteId === bia.id,
    'conversa passou para o atendente de destino',
  );
  conferir(
    depoisDaTransferencia?.ultimaRespostaAtendenteEm === null,
    'prazo de 15 minutos reinicia para quem recebeu',
  );

  console.log('\nauto-liberacao por inatividade (ETP8):');
  await prisma.conversa.update({
    where: { id: conversa.id },
    data: {
      assumidaEm: new Date(Date.now() - 20 * 60 * 1000),
      ultimaRespostaAtendenteEm: null,
    },
  });

  const manutencao = await chamar(admin, 'POST', '/fila/manutencao');
  conferir(
    (manutencao.corpo as { liberadas: number }).liberadas >= 1,
    'varredura devolveu a conversa parada para a fila',
  );

  const liberada = await conversaNoBanco(conversa.id);
  conferir(
    liberada?.status === StatusConversa.AGUARDANDO && liberada.atendenteId === null,
    'conversa voltou para a fila sem atendente',
  );

  const notas = await prisma.mensagem.findMany({
    where: { conversaId: conversa.id, remetente: 'SISTEMA' },
    orderBy: { criadoEm: 'asc' },
  });
  conferir(
    notas.length >= 3,
    `historico registra as trocas de mao (${notas.length} nota(s))`,
  );
  conferir(
    notas.every(
      (nota) => nota.statusEntrega === 'INTERNA' && nota.waMessageId === null,
    ),
    'notas do sistema ficam fora das metricas de envio e nunca vao para a Meta',
  );
  conferir(
    // O texto vem cifrado do cliente cru (ETP15): abrir antes de conferir.
    notas.some((nota) => abrir(nota.texto)?.includes('15 minutos')),
    'nota explica a devolucao automatica',
  );

  console.log('\ndistribuicao automatica (ETP9):');
  // Ana carregada, Bia livre: a proxima sugestao deve ir para Bia.
  const outroCliente = await prisma.cliente.create({
    data: {
      clinicaId: clinica.id,
      telefone: `5511901${EXECUCAO}`.slice(0, 13),
      nome: 'Paciente Extra',
    },
  });
  const conversaDaAna = await prisma.conversa.create({
    data: {
      clinicaId: clinica.id,
      clienteId: outroCliente.id,
      status: StatusConversa.EM_ATENDIMENTO,
      atendenteId: ana.id,
      assumidaEm: new Date(),
      ultimaRespostaAtendenteEm: new Date(),
    },
  });

  await chamar(bia, 'POST', `/fila/${conversa.id}/assumir`);
  await chamar(bia, 'POST', `/fila/${conversa.id}/liberar`, {
    motivo: 'teste de distribuicao',
  });

  const comSugestao = await conversaNoBanco(conversa.id);
  conferir(
    comSugestao?.atendenteSugeridoId === bia.id,
    `sugestao foi para o atendente com menos carga (${
      comSugestao?.atendenteSugeridoId === bia.id ? 'Bia' : 'outro'
    })`,
  );

  const offline = await chamar(bia, 'PUT', '/fila/presenca', { online: false });
  conferir(
    (offline.corpo as { sugestoesRedistribuidas: number })
      .sugestoesRedistribuidas >= 1,
    'ficar offline redistribui as sugestoes pendentes',
  );

  const redistribuida = await conversaNoBanco(conversa.id);
  conferir(
    redistribuida?.atendenteSugeridoId === ana.id,
    'sugestao passou para quem continua online',
  );

  console.log('\nlimpeza:');
  await prisma.cliente.deleteMany({
    where: { id: { in: [cliente.id, outroCliente.id] } },
  });
  await prisma.usuario.deleteMany({
    where: { email: { contains: `-${EXECUCAO}@teste.local` } },
  });
  const sobrou = await prisma.conversa.count({
    where: { id: { in: [conversa.id, conversaDaAna.id] } },
  });
  conferir(sobrou === 0, 'conversas e atendentes de teste removidos');

  await prisma.usuario.updateMany({
    where: { id: { in: onlineAntes.map((usuario) => usuario.id) } },
    data: { online: true },
  });
  ok('presenca dos usuarios da clinica devolvida ao estado original');
}

main()
  .catch((erro) => {
    console.error(erro);
    falhas += 1;
  })
  .finally(async () => {
    // Rede de seguranca: se o teste quebrou no meio, os usuarios temporarios nao
    // podem ficar no banco com senha conhecida.
    await prisma.usuario
      .deleteMany({ where: { email: { contains: `-${EXECUCAO}@teste.local` } } })
      .catch(() => undefined);
    await prisma.$disconnect();

    console.log(
      falhas === 0
        ? '\nFila multiatendente verificada.'
        : `\n${falhas} verificacao(oes) falharam.`,
    );
    process.exit(falhas === 0 ? 0 : 1);
  });
