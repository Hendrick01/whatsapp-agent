/**
 * Verificacao ponta a ponta dos templates da Meta (ETP2/ETP14), Fase 14.5.
 *
 * Prova as duas coisas que a fase abriu, contra a API e o Postgres de verdade:
 *
 *   1. **Gestao de templates** — a clinica consegue registrar a aprovacao, que
 *      e o que destrava as automacoes pagas da ETP14. Ate aqui o status nascia
 *      PENDENTE e nada no sistema o mudava.
 *   2. **Envio manual de template** — o atendente consegue responder quem esta
 *      fora da janela de 24h. Ate aqui o painel avisava que so dava por
 *      template e nao oferecia nenhum caminho.
 *
 *   docker compose exec api npm run verifica:templates -w @whatsapp-agent/api
 */
import {
  CategoriaTemplate,
  PapelUsuario,
  PrismaClient,
  StatusAprovacaoMeta,
  StatusConversa,
  TipoMensagem,
} from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { abrir, fechar } from './cripto';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const EXECUCAO = Date.now().toString(36);
const DIGITOS = String(Date.now()).slice(-9);
const SENHA = 'templates-de-teste-12345';

const prisma = new PrismaClient();

let falhas = 0;
const ok = (mensagem: string): void => console.log(`  ok   ${mensagem}`);
const falha = (mensagem: string): void => {
  falhas += 1;
  console.error(`  FALHA ${mensagem}`);
};
const conferir = (condicao: boolean, mensagem: string): void =>
  condicao ? ok(mensagem) : falha(mensagem);

async function logar(email: string, senha: string): Promise<string> {
  const resposta = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha }),
  });

  if (resposta.status !== 200) {
    throw new Error(`login de ${email} falhou com ${resposta.status}`);
  }

  return ((await resposta.json()) as { accessToken: string }).accessToken;
}

async function chamar<T>(
  token: string,
  metodo: string,
  caminho: string,
  corpo?: unknown,
): Promise<{ status: number; corpo: T }> {
  const resposta = await fetch(`${BASE_URL}/api${caminho}`, {
    method: metodo,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    ...(corpo ? { body: JSON.stringify(corpo) } : {}),
  });

  const texto = await resposta.text();

  return { status: resposta.status, corpo: (texto ? JSON.parse(texto) : {}) as T };
}

interface TemplateDoPainel {
  id: string;
  nome: string;
  status: StatusAprovacaoMeta;
  parametros: number;
  usadoPorAutomacao: boolean;
}

async function main(): Promise<void> {
  const clinica = await prisma.clinica.findFirstOrThrow({ where: { ativa: true } });

  const emailAtendente = `templates-${EXECUCAO}@teste.local`;
  const atendente = await prisma.usuario.create({
    data: {
      clinicaId: clinica.id,
      nome: `Atendente Templates ${EXECUCAO}`,
      email: emailAtendente,
      senhaHash: await bcrypt.hash(SENHA, 10),
      papel: PapelUsuario.ATENDENTE,
    },
  });

  const admin = await logar(
    process.env.SEED_ADMIN_EMAIL ?? 'admin@clinica.local',
    process.env.SEED_ADMIN_SENHA ?? 'admin12345',
  );
  const tokenAtendente = await logar(emailAtendente, SENHA);

  // --- gestao ---------------------------------------------------------------
  console.log('\ngestao de templates (ETP2):');
  const lista = await chamar<TemplateDoPainel[]>(admin, 'GET', '/templates');
  conferir(lista.status === 200, 'admin lista os templates');

  const lembrete = lista.corpo.find(
    (template) => template.nome === 'lembrete_consulta',
  );
  conferir(
    lembrete?.parametros === 3,
    `a quantidade de campos sai do texto (veio ${lembrete?.parametros})`,
  );
  conferir(
    lembrete?.usadoPorAutomacao === true,
    'o template da automacao vem marcado como tal',
  );

  const statusOriginal = lembrete!.status;

  const textoTorto = await chamar(admin, 'PATCH', `/templates/${lembrete!.id}`, {
    texto: 'Olá, {{1}}! Consulta amanhã, {{2}}.',
  });
  conferir(
    textoTorto.status === 400,
    'texto com menos campos do que a automacao manda e recusado (400)',
  );

  const numeracaoTorta = await chamar(
    admin,
    'PATCH',
    `/templates/${lembrete!.id}`,
    { texto: 'Olá, {{1}}! Dia {{3}}, na {{4}}.' },
  );
  conferir(
    numeracaoTorta.status === 400,
    'numeracao com furo e recusada antes de a Meta rejeitar (400)',
  );

  const aprovar = await chamar<TemplateDoPainel>(
    admin,
    'PATCH',
    `/templates/${lembrete!.id}`,
    { status: StatusAprovacaoMeta.APROVADO },
  );
  conferir(
    aprovar.status === 200 &&
      aprovar.corpo.status === StatusAprovacaoMeta.APROVADO,
    'marcar como aprovado e o que destrava a automacao da ETP14',
  );
  conferir(
    (
      await prisma.templateMensagem.findUniqueOrThrow({
        where: { id: lembrete!.id },
      })
    ).status === StatusAprovacaoMeta.APROVADO,
    'a aprovacao ficou gravada no banco',
  );

  const protegido = await chamar(admin, 'DELETE', `/templates/${lembrete!.id}`);
  conferir(
    protegido.status === 400,
    'template usado por automacao nao pode ser removido',
  );

  console.log('\npermissoes:');
  const leituraDoAtendente = await chamar<TemplateDoPainel[]>(
    tokenAtendente,
    'GET',
    '/templates',
  );
  conferir(
    leituraDoAtendente.status === 200,
    'atendente le a lista (precisa dela para responder fora da janela)',
  );

  const escritaDoAtendente = await chamar(
    tokenAtendente,
    'PATCH',
    `/templates/${lembrete!.id}`,
    { status: StatusAprovacaoMeta.PENDENTE },
  );
  conferir(
    escritaDoAtendente.status === 403,
    'atendente nao muda o que sai em nome da clinica (403)',
  );

  // --- envio manual ---------------------------------------------------------
  console.log('\nenvio de template fora da janela de 24h (ETP2/ETP6):');
  const livre = await chamar<TemplateDoPainel>(admin, 'POST', '/templates', {
    nome: `reativacao_${EXECUCAO}`,
    texto: 'Olá, {{1}}! Faz um tempo que não nos vemos na {{2}}.',
    categoria: CategoriaTemplate.MARKETING,
  });
  conferir(livre.status === 201, 'template livre criado');
  await chamar(admin, 'PATCH', `/templates/${livre.corpo.id}`, {
    status: StatusAprovacaoMeta.APROVADO,
  });

  // Conversa com a ultima mensagem do paciente ha dois dias: janela fechada.
  const doisDiasAtras = new Date(Date.now() - 48 * 60 * 60 * 1000);
  const cliente = await prisma.cliente.create({
    data: {
      clinicaId: clinica.id,
      telefone: `5511${DIGITOS}`,
      nome: fechar('Paciente Fora da Janela'),
    },
  });
  const conversa = await prisma.conversa.create({
    data: {
      clinicaId: clinica.id,
      clienteId: cliente.id,
      status: StatusConversa.EM_ATENDIMENTO,
      atendenteId: atendente.id,
      assumidaEm: new Date(),
      ultimaMensagemEm: doisDiasAtras,
      ultimaMensagemClienteEm: doisDiasAtras,
    },
  });

  const detalhe = await chamar<{ dentroDaJanela: boolean }>(
    tokenAtendente,
    'GET',
    `/conversas/${conversa.id}`,
  );
  conferir(
    detalhe.corpo.dentroDaJanela === false,
    'o painel enxerga a janela como fechada',
  );

  const textoLivre = await chamar<{ message?: string }>(
    tokenAtendente,
    'POST',
    `/conversas/${conversa.id}/mensagens`,
    { texto: 'oi, tudo bem?' },
  );
  conferir(
    textoLivre.status === 400,
    `texto livre fora da janela e recusado com 400, nao 500 (veio ${textoLivre.status})`,
  );
  conferir(
    JSON.stringify(textoLivre.corpo).includes('template aprovado'),
    'a recusa diz qual e o caminho que funciona',
  );

  const faltandoCampo = await chamar(
    tokenAtendente,
    'POST',
    `/conversas/${conversa.id}/template`,
    { templateId: livre.corpo.id, parametros: ['Marina'] },
  );
  conferir(
    faltandoCampo.status === 400,
    'quantidade de valores diferente da do texto e recusada (400)',
  );

  const envio = await chamar<{ texto: string; waMessageId: string }>(
    tokenAtendente,
    'POST',
    `/conversas/${conversa.id}/template`,
    {
      templateId: livre.corpo.id,
      parametros: ['Marina', 'Clínica Modelo'],
    },
  );
  conferir(
    envio.status === 201,
    `template enviado fora da janela (veio ${envio.status})`,
  );
  conferir(
    envio.corpo.texto ===
      'Olá, Marina! Faz um tempo que não nos vemos na Clínica Modelo.',
    'a resposta devolve o texto final, com os valores no lugar',
  );

  const registrada = await prisma.mensagem.findUniqueOrThrow({
    where: { waMessageId: envio.corpo.waMessageId },
  });
  conferir(
    registrada.tipo === TipoMensagem.TEMPLATE,
    'a mensagem fica registrada como TEMPLATE no historico',
  );
  conferir(
    registrada.usuarioId === atendente.id,
    'o envio manual fica no nome do atendente, nao do sistema',
  );
  conferir(
    abrir(registrada.texto)?.includes('Marina') === true,
    'o historico guarda os valores usados',
  );

  const naoAprovado = await prisma.templateMensagem.create({
    data: {
      clinicaId: clinica.id,
      nome: `pendente_${EXECUCAO}`,
      texto: 'Oi {{1}}!',
      categoria: CategoriaTemplate.UTILITY,
    },
  });
  const recusado = await chamar(
    tokenAtendente,
    'POST',
    `/conversas/${conversa.id}/template`,
    { templateId: naoAprovado.id, parametros: ['Marina'] },
  );
  conferir(
    recusado.status === 400,
    'template ainda nao aprovado na Meta nao sai (400)',
  );

  await limpar(
    [cliente.id],
    [atendente.id],
    [livre.corpo.id, naoAprovado.id],
    lembrete!.id,
    statusOriginal,
  );
}

async function limpar(
  clientes: string[],
  usuarios: string[],
  templates: string[],
  templateDaAutomacao: string,
  statusOriginal: StatusAprovacaoMeta,
): Promise<void> {
  console.log('\nlimpeza:');
  await prisma.logAuditoria.deleteMany({
    where: { usuarioId: { in: usuarios } },
  });
  await prisma.cliente.deleteMany({ where: { id: { in: clientes } } });
  await prisma.usuario.deleteMany({ where: { id: { in: usuarios } } });
  await prisma.templateMensagem.deleteMany({
    where: { id: { in: templates } },
  });
  // O template do seed volta como estava, para o script poder rodar de novo.
  await prisma.templateMensagem.update({
    where: { id: templateDaAutomacao },
    data: { status: statusOriginal },
  });
  ok('dados de teste removidos');
}

main()
  .catch((erro) => {
    falhas += 1;
    console.error('\nerro inesperado:', erro);
  })
  .finally(async () => {
    await prisma.$disconnect();

    if (falhas > 0) {
      console.error(`\n${falhas} verificacao(oes) falharam.`);
      process.exit(1);
    }

    console.log('\nTemplates verificados.');
  });
