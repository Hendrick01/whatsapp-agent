/**
 * Verificacao ponta a ponta da configuracao da clinica e do reset de senha
 * (Fase 14.5, itens 3 e 4).
 *
 * Os dois buracos que estes itens fecharam:
 *   - horario de atendimento, fuso e ids da Meta so existiam via seed ou SQL,
 *     entao mudar o expediente exigia um desenvolvedor;
 *   - atendente que esquecia a senha ficava travado ate alguem mexer no banco.
 *
 * O script devolve a clinica ao estado original no fim — ele mexe no horario de
 * verdade, que e o mesmo que o `simula:webhook` usa.
 *
 *   docker compose exec api npm run verifica:configuracao -w @whatsapp-agent/api
 */
import { PapelUsuario, Prisma, PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const EXECUCAO = Date.now().toString(36);
const SENHA = 'configuracao-de-teste-12345';

const prisma = new PrismaClient();

let falhas = 0;
const ok = (mensagem: string): void => console.log(`  ok   ${mensagem}`);
const falha = (mensagem: string): void => {
  falhas += 1;
  console.error(`  FALHA ${mensagem}`);
};
const conferir = (condicao: boolean, mensagem: string): void =>
  condicao ? ok(mensagem) : falha(mensagem);

async function logar(
  email: string,
  senha: string,
): Promise<{ status: number; token: string }> {
  const resposta = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha }),
  });

  const corpo = (await resposta.json().catch(() => ({}))) as {
    accessToken?: string;
  };

  return { status: resposta.status, token: corpo.accessToken ?? '' };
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

interface Configuracao {
  nome: string;
  fusoHorario: string;
  horarioAtendimento: Record<string, Array<{ inicio: string; fim: string }>>;
  horarioPadrao: boolean;
  metaPhoneNumberId: string | null;
}

async function main(): Promise<void> {
  const clinica = await prisma.clinica.findFirstOrThrow({ where: { ativa: true } });
  const original = {
    horarioAtendimento: clinica.horarioAtendimento,
    fusoHorario: clinica.fusoHorario,
    metaPhoneNumberId: clinica.metaPhoneNumberId,
  };

  const admin = (
    await logar(
      process.env.SEED_ADMIN_EMAIL ?? 'admin@clinica.local',
      process.env.SEED_ADMIN_SENHA ?? 'admin12345',
    )
  ).token;

  const criados: string[] = [];

  for (const [papel, apelido] of [
    [PapelUsuario.SUPERVISOR, 'supervisor'],
    [PapelUsuario.ATENDENTE, 'atendente'],
  ] as const) {
    const usuario = await prisma.usuario.create({
      data: {
        clinicaId: clinica.id,
        nome: `${apelido} ${EXECUCAO}`,
        email: `${apelido}-${EXECUCAO}@teste.local`,
        senhaHash: await bcrypt.hash(SENHA, 10),
        papel,
      },
    });
    criados.push(usuario.id);
  }

  const emailSupervisor = `supervisor-${EXECUCAO}@teste.local`;
  const emailAtendente = `atendente-${EXECUCAO}@teste.local`;
  const supervisor = (await logar(emailSupervisor, SENHA)).token;
  const atendente = (await logar(emailAtendente, SENHA)).token;

  // --- configuracao da clinica ---------------------------------------------
  console.log('\nconfiguracao da clinica (item 3):');
  const leitura = await chamar<Configuracao>(admin, 'GET', '/clinica');
  conferir(leitura.status === 200, 'admin le a configuracao');
  conferir(
    leitura.corpo.nome === clinica.nome,
    'a configuracao traz a clinica do token',
  );

  const semDia = await chamar(admin, 'PATCH', '/clinica', {
    horarioAtendimento: {},
  });
  conferir(
    semDia.status === 400,
    'horario vazio e recusado: valeria como "nao configurado" (400)',
  );

  const sobreposto = await chamar(admin, 'PATCH', '/clinica', {
    horarioAtendimento: {
      '1': [
        { inicio: '08:00', fim: '13:00' },
        { inicio: '12:00', fim: '18:00' },
      ],
    },
  });
  conferir(sobreposto.status === 400, 'janelas sobrepostas sao recusadas (400)');

  const invertido = await chamar(admin, 'PATCH', '/clinica', {
    horarioAtendimento: { '1': [{ inicio: '18:00', fim: '08:00' }] },
  });
  conferir(invertido.status === 400, 'fim antes do inicio e recusado (400)');

  const fusoTorto = await chamar(admin, 'PATCH', '/clinica', {
    fusoHorario: 'America/Nao_Existe',
  });
  conferir(
    fusoTorto.status === 400,
    'fuso inexistente e recusado antes de o bot atender na hora errada (400)',
  );

  const novoHorario = {
    '1': [
      { inicio: '09:00', fim: '12:00' },
      { inicio: '14:00', fim: '19:00' },
    ],
    '3': [{ inicio: '09:00', fim: '17:00' }],
  };
  const salvo = await chamar<Configuracao>(admin, 'PATCH', '/clinica', {
    horarioAtendimento: novoHorario,
  });
  conferir(salvo.status === 200, 'horario valido e aceito');
  conferir(
    salvo.corpo.horarioPadrao === false,
    'a resposta diz que agora existe horario configurado',
  );
  // Comparado campo a campo, e nao por string: o jsonb do Postgres reordena as
  // chaves do objeto, entao `JSON.stringify` compararia a ordem, nao o valor.
  const gravado = (
    await prisma.clinica.findUniqueOrThrow({ where: { id: clinica.id } })
  ).horarioAtendimento as unknown as Record<
    string,
    Array<{ inicio: string; fim: string }>
  >;
  conferir(
    Object.keys(gravado).sort().join(',') === '1,3',
    `so os dias informados ficaram (veio ${Object.keys(gravado).sort().join(',')})`,
  );
  conferir(
    gravado['1']?.length === 2 &&
      gravado['1'][0].inicio === '09:00' &&
      gravado['1'][0].fim === '12:00' &&
      gravado['1'][1].inicio === '14:00' &&
      gravado['1'][1].fim === '19:00',
    'o intervalo de almoco ficou gravado como dois blocos',
  );

  console.log('\npermissoes da configuracao:');
  const supervisorNoHorario = await chamar(supervisor, 'PATCH', '/clinica', {
    horarioAtendimento: { '2': [{ inicio: '08:00', fim: '12:00' }] },
  });
  conferir(
    supervisorNoHorario.status === 200,
    'supervisor ajusta o expediente (e operacao, nao integracao)',
  );

  const supervisorNaMeta = await chamar(supervisor, 'PATCH', '/clinica', {
    metaPhoneNumberId: '999999999999999',
  });
  // Desde o Lote 8 o numero da Meta e ligado pelo operador, na area
  // Plataforma; a configuracao da empresa nem aceita mais esses campos.
  conferir(
    supervisorNaMeta.status === 400,
    'supervisor nao mexe nos ids da Meta (400: o campo nao existe aqui)',
  );

  const atendenteNaConfiguracao = await chamar(atendente, 'GET', '/clinica');
  conferir(
    atendenteNaConfiguracao.status === 403,
    'atendente nao ve a configuracao (403)',
  );

  // Nem o admin troca o numero por aqui, nem para o de outra empresa. O 409
  // de numero repetido mora na area Plataforma (whatsapp-da-empresa.service).
  const outra = await prisma.clinica.create({
    data: {
      nome: `Clinica Vizinha ${EXECUCAO}`,
      slug: `vizinha-${EXECUCAO}`,
      metaPhoneNumberId: `999${EXECUCAO}`,
    },
  });
  const numeroDaVizinha = await chamar(admin, 'PATCH', '/clinica', {
    metaPhoneNumberId: outra.metaPhoneNumberId,
  });
  const depois = await prisma.clinica.findUniqueOrThrow({
    where: { id: clinica.id },
    select: { metaPhoneNumberId: true },
  });
  conferir(
    numeroDaVizinha.status === 400 &&
      depois.metaPhoneNumberId === original.metaPhoneNumberId,
    'admin nao troca o numero da Meta pela configuracao (400, nada gravado)',
  );

  // --- reset de senha -------------------------------------------------------
  console.log('\nreset de senha (item 4):');
  const alvo = await prisma.usuario.findUniqueOrThrow({
    where: { email: emailAtendente },
  });

  const resetPeloAtendente = await chamar(
    atendente,
    'POST',
    `/usuarios/${alvo.id}/senha`,
  );
  conferir(
    resetPeloAtendente.status === 403,
    'atendente nao reseta senha de ninguem (403)',
  );

  const adminId = (
    await prisma.usuario.findUniqueOrThrow({
      where: { email: process.env.SEED_ADMIN_EMAIL ?? 'admin@clinica.local' },
    })
  ).id;
  const autoReset = await chamar(admin, 'POST', `/usuarios/${adminId}/senha`);
  conferir(
    autoReset.status === 403,
    'admin nao reseta a propria senha: para isso existe a troca com a atual (403)',
  );

  const reset = await chamar<{ senhaTemporaria: string }>(
    admin,
    'POST',
    `/usuarios/${alvo.id}/senha`,
  );
  conferir(reset.status === 200, 'admin reseta a senha do atendente');
  conferir(
    typeof reset.corpo.senhaTemporaria === 'string' &&
      reset.corpo.senhaTemporaria.length >= 12,
    'a senha temporaria e gerada pelo servidor, nao escolhida por quem reseta',
  );

  const senhaAntiga = await logar(emailAtendente, SENHA);
  conferir(senhaAntiga.status === 401, 'a senha antiga deixa de valer (401)');

  const comTemporaria = await logar(
    emailAtendente,
    reset.corpo.senhaTemporaria,
  );
  conferir(comTemporaria.status === 200, 'a senha temporaria entra');

  console.log('\nsessao restrita por senha temporaria:');
  const rotaComum = await chamar(comTemporaria.token, 'GET', '/conversas');
  conferir(
    rotaComum.status === 403,
    'o token so serve para trocar a senha: rota comum devolve 403',
  );
  conferir(
    JSON.stringify(rotaComum.corpo).includes('senha nova'),
    'a recusa diz o que precisa ser feito',
  );

  const perfil = await chamar<{ deveTrocarSenha: boolean }>(
    comTemporaria.token,
    'GET',
    '/auth/me',
  );
  conferir(
    perfil.status === 200 && perfil.corpo.deveTrocarSenha === true,
    'o proprio perfil continua acessivel e sinaliza a pendencia',
  );

  const trocou = await chamar<{ accessToken: string }>(
    comTemporaria.token,
    'POST',
    '/auth/senha',
    {
      senhaAtual: reset.corpo.senhaTemporaria,
      novaSenha: 'senha-escolhida-pelo-usuario',
    },
  );
  conferir(trocou.status === 200, 'a troca de senha e alcancavel (200)');

  const semSair = await chamar(trocou.corpo.accessToken, 'GET', '/conversas');
  conferir(
    semSair.status === 200,
    'a troca devolve um acesso sem a restricao, sem precisar entrar de novo',
  );

  const depoisDaTroca = await logar(
    emailAtendente,
    'senha-escolhida-pelo-usuario',
  );
  const liberado = await chamar(depoisDaTroca.token, 'GET', '/conversas');
  conferir(
    liberado.status === 200,
    'depois de trocar, o painel volta a funcionar',
  );
  conferir(
    (await prisma.usuario.findUniqueOrThrow({ where: { id: alvo.id } }))
      .deveTrocarSenha === false,
    'a pendencia foi limpa no banco',
  );

  await restaurar(clinica.id, original, criados, outra.id);
}

async function restaurar(
  clinicaId: string,
  original: {
    horarioAtendimento: Prisma.JsonValue;
    fusoHorario: string;
    metaPhoneNumberId: string | null;
  },
  usuarios: string[],
  clinicaVizinha: string,
): Promise<void> {
  console.log('\nlimpeza:');
  await prisma.logAuditoria.deleteMany({
    where: { usuarioId: { in: usuarios } },
  });
  await prisma.usuario.deleteMany({ where: { id: { in: usuarios } } });
  await prisma.clinica.delete({ where: { id: clinicaVizinha } });
  // O horario e o mesmo que o `simula:webhook` usa: devolver ao original evita
  // que este script quebre os outros.
  await prisma.clinica.update({
    where: { id: clinicaId },
    data: {
      horarioAtendimento: original.horarioAtendimento as Prisma.InputJsonValue,
      fusoHorario: original.fusoHorario,
      metaPhoneNumberId: original.metaPhoneNumberId,
    },
  });
  ok('clinica devolvida ao estado original e usuarios de teste removidos');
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

    console.log('\nConfiguracao da clinica e reset de senha verificados.');
  });
