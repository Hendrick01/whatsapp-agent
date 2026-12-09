/**
 * Verificacao ponta a ponta do dashboard (ETP12).
 *
 * Monta um cenario com numeros conhecidos — leads de duas campanhas, conversa
 * respondida e conversa sem resposta, consultas atendida e faltada, valores
 * cobrados e investimento — e confere cada indicador da etapa contra o que a
 * rota devolve. Apaga tudo no fim.
 *
 *   docker compose exec api npm run verifica:metricas -w @whatsapp-agent/api
 */
import {
  CanalCampanha,
  PapelUsuario,
  Prisma,
  PrismaClient,
  RemetenteMensagem,
  StatusAgendamento,
  StatusConversa,
} from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const EXECUCAO = Date.now().toString(36);
/** Sufixo so de digitos: telefone com letra perderia o DDD na hora de estimar. */
const SUFIXO = String(Date.now()).slice(-6);
const SENHA = 'metricas-de-teste-12345';

const prisma = new PrismaClient();

let falhas = 0;
const ok = (mensagem: string): void => console.log(`  ok   ${mensagem}`);
const falha = (mensagem: string): void => {
  falhas += 1;
  console.error(`  FALHA ${mensagem}`);
};
const conferir = (condicao: boolean, mensagem: string): void =>
  condicao ? ok(mensagem) : falha(mensagem);

interface Metricas {
  leads: {
    recebidos: number;
    porCampanha: { rotulo: string; total: number }[];
    porCidade: { rotulo: string; total: number; estimados: number }[];
  };
  atendimento: {
    conversasComHumano: number;
    conversasRespondidas: number;
    taxaDeResposta: number | null;
    tempoMedioPrimeiraRespostaMin: number | null;
    respondidasNoPrazo: number;
    taxaNoPrazo: number | null;
  };
  agenda: {
    agendamentos: number;
    compareceram: number;
    faltaram: number;
    taxaDeComparecimento: number | null;
  };
  conversoes: {
    porAtendente: { nome: string; marcadas: number; compareceram: number }[];
    porDentista: { nome: string; atendidas: number; faltas: number }[];
  };
  campanhas: {
    campanhaId: string;
    nome: string;
    receita: number;
    investimento: number | null;
    roi: number | null;
  }[];
}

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

const minutos = (quantidade: number): number => quantidade * 60000;

/**
 * Desde o Lote 2 a primeira resposta conta minutos de expediente. Com o
 * horario real da clinica o resultado dependeria da hora em que o script roda;
 * durante a verificacao a clinica atende o dia todo, sem feriado, e o original
 * volta no fim.
 */
const ABERTA_O_DIA_TODO = Object.fromEntries(
  ['1', '2', '3', '4', '5', '6', '7'].map((dia) => [
    dia,
    [{ inicio: '00:00', fim: '23:59' }],
  ]),
);
const SEM_FERIADO = {
  nacionais: false,
  carnaval: false,
  corpusChristi: false,
  fechada: [],
  abre: [],
};
let restaurarClinica: (() => Promise<unknown>) | undefined;

async function main(): Promise<void> {
  const clinica = await prisma.clinica.findFirstOrThrow();
  const agora = new Date();

  restaurarClinica = () =>
    prisma.clinica.update({
      where: { id: clinica.id },
      data: {
        horarioAtendimento: clinica.horarioAtendimento ?? Prisma.DbNull,
        feriados: clinica.feriados ?? Prisma.DbNull,
      },
    });
  await prisma.clinica.update({
    where: { id: clinica.id },
    data: { horarioAtendimento: ABERTA_O_DIA_TODO, feriados: SEM_FERIADO },
  });
  // Janela estreita em torno de agora: o banco de desenvolvimento tem dados de
  // outras execucoes, e o teste precisa medir so o que ele mesmo criou.
  const de = new Date(agora.getTime() - minutos(30));
  const ate = new Date(agora.getTime() + minutos(30));

  console.log(`Verificando o dashboard da clinica "${clinica.nome}"\n`);
  console.log('cenario:');

  const emailSup = `metricas-s-${EXECUCAO}@teste.local`;
  const emailAtendente = `metricas-a-${EXECUCAO}@teste.local`;

  for (const [email, nome, papel] of [
    [emailSup, 'Sup Métricas', PapelUsuario.SUPERVISOR],
    [emailAtendente, 'Ana Métricas', PapelUsuario.ATENDENTE],
  ] as const) {
    await prisma.usuario.create({
      data: {
        clinicaId: clinica.id,
        nome,
        email,
        senhaHash: await bcrypt.hash(SENHA, 10),
        papel,
      },
    });
  }

  const sup = await logar(emailSup, SENHA);
  const atendenteToken = await logar(emailAtendente, SENHA);
  const atendente = await prisma.usuario.findUniqueOrThrow({
    where: { email: emailAtendente },
    select: { id: true },
  });

  const campanhaPaga = await prisma.campanha.create({
    data: {
      clinicaId: clinica.id,
      nome: `Campanha paga ${EXECUCAO}`,
      canal: CanalCampanha.FACEBOOK,
    },
  });
  const dentista = await prisma.dentista.create({
    data: { clinicaId: clinica.id, nome: `Dr. Métricas ${EXECUCAO}` },
  });

  // Tres leads: dois da campanha paga (um com cidade informada, outro so com
  // DDD) e um sem campanha.
  const marina = await prisma.cliente.create({
    data: {
      clinicaId: clinica.id,
      telefone: `5511940${SUFIXO}`,
      nome: 'Marina Métricas',
      cidade: 'Santo André',
      campanhaId: campanhaPaga.id,
    },
  });
  const joao = await prisma.cliente.create({
    data: {
      clinicaId: clinica.id,
      telefone: `5531940${SUFIXO}`,
      nome: 'João Métricas',
      campanhaId: campanhaPaga.id,
    },
  });
  const semCampanha = await prisma.cliente.create({
    data: {
      clinicaId: clinica.id,
      telefone: `5511941${SUFIXO}`,
      nome: 'Sem Campanha',
    },
  });

  // Conversa respondida em 10 minutos e conversa que ninguem respondeu.
  const respondida = await prisma.conversa.create({
    data: {
      clinicaId: clinica.id,
      clienteId: marina.id,
      status: StatusConversa.EM_ATENDIMENTO,
      atendenteId: atendente.id,
      criadoEm: new Date(agora.getTime() - minutos(25)),
      // Relogio da primeira resposta (Lote 2): parte da escalada, nao do
      // nascimento; os 5 minutos de triagem ficam de fora.
      escaladaEm: new Date(agora.getTime() - minutos(20)),
      ultimaMensagemEm: agora,
    },
  });
  await prisma.conversa.create({
    data: {
      clinicaId: clinica.id,
      clienteId: joao.id,
      status: StatusConversa.AGUARDANDO,
      criadoEm: new Date(agora.getTime() - minutos(15)),
      escaladaEm: new Date(agora.getTime() - minutos(15)),
      ultimaMensagemEm: agora,
    },
  });
  // Conversa ainda com o bot: nao entra na taxa de resposta.
  await prisma.conversa.create({
    data: {
      clinicaId: clinica.id,
      clienteId: semCampanha.id,
      status: StatusConversa.BOT,
      criadoEm: new Date(agora.getTime() - minutos(10)),
      ultimaMensagemEm: agora,
    },
  });
  await prisma.mensagem.create({
    data: {
      clinicaId: clinica.id,
      conversaId: respondida.id,
      remetente: RemetenteMensagem.ATENDENTE,
      texto: 'Bom dia! Posso ajudar?',
      usuarioId: atendente.id,
      enviadaEm: new Date(agora.getTime() - minutos(10)),
    },
  });

  // Duas consultas: uma atendida (com valor) e uma faltada.
  const atendida = await chamar<{ id: string }>(
    atendenteToken,
    'POST',
    '/agendamentos',
    {
      clienteId: marina.id,
      dentistaId: dentista.id,
      conversaId: respondida.id,
      inicioEm: new Date(agora.getTime() - minutos(25)).toISOString(),
      duracaoMinutos: 15,
      valor: 1200,
    },
  );
  const faltada = await chamar<{ id: string }>(
    atendenteToken,
    'POST',
    '/agendamentos',
    {
      clienteId: joao.id,
      dentistaId: dentista.id,
      inicioEm: new Date(agora.getTime() + minutos(10)).toISOString(),
      duracaoMinutos: 15,
      valor: 800,
    },
  );

  conferir(atendida.status === 201, `consulta com valor criada (${atendida.status})`);
  conferir(
    faltada.status === 201,
    `segunda consulta criada sem conflito de horario (${faltada.status})`,
  );

  await chamar(atendenteToken, 'POST', `/agendamentos/${atendida.corpo.id}/status`, {
    status: StatusAgendamento.ATENDIDO,
  });
  await chamar(atendenteToken, 'POST', `/agendamentos/${faltada.corpo.id}/status`, {
    status: StatusAgendamento.FALTOU,
  });

  const query = `?de=${encodeURIComponent(de.toISOString())}&ate=${encodeURIComponent(
    ate.toISOString(),
  )}`;

  console.log('leads (ETP12):');
  const metricas = (await chamar<Metricas>(sup, 'GET', `/metricas${query}`)).corpo;

  conferir(metricas.leads.recebidos === 3, 'tres leads no periodo');
  conferir(
    metricas.leads.porCampanha.find((l) => l.rotulo === campanhaPaga.nome)
      ?.total === 2,
    'dois leads atribuidos a campanha paga',
  );
  conferir(
    (metricas.leads.porCampanha.find((l) => l.rotulo === 'Sem campanha')
      ?.total ?? 0) >= 1,
    'lead sem campanha aparece separado',
  );

  const santoAndre = metricas.leads.porCidade.find(
    (l) => l.rotulo === 'Santo André',
  );
  const beloHorizonte = metricas.leads.porCidade.find(
    (l) => l.rotulo === 'Belo Horizonte',
  );
  conferir(
    santoAndre?.total === 1 && santoAndre.estimados === 0,
    'cidade informada entra sem estimativa',
  );
  conferir(
    beloHorizonte !== undefined && beloHorizonte.estimados >= 1,
    'telefone com DDD 31 vira Belo Horizonte estimado',
  );

  console.log('\natendimento (ETP12):');
  conferir(
    metricas.atendimento.conversasComHumano === 2,
    'conversa ainda com o bot fica fora do denominador',
  );
  conferir(
    metricas.atendimento.conversasRespondidas === 1 &&
      metricas.atendimento.taxaDeResposta === 0.5,
    'taxa de resposta de 50% (uma respondida de duas)',
  );
  conferir(
    // Folga de 1,5 min: perto da meia-noite o minuto 23:59-00:00 fica fora.
    metricas.atendimento.tempoMedioPrimeiraRespostaMin !== null &&
      Math.abs(metricas.atendimento.tempoMedioPrimeiraRespostaMin - 10) < 1.5,
    `primeira resposta media de ~10 min (${metricas.atendimento.tempoMedioPrimeiraRespostaMin})`,
  );
  conferir(
    metricas.atendimento.respondidasNoPrazo === 1 &&
      metricas.atendimento.taxaNoPrazo === 0.5,
    `no prazo de 10 min: 1 de 2, a sem resposta vencida entra na conta (${metricas.atendimento.taxaNoPrazo})`,
  );

  console.log('\nagenda e conversoes (ETP12):');
  conferir(metricas.agenda.agendamentos === 2, 'duas consultas no periodo');
  conferir(
    metricas.agenda.compareceram === 1 && metricas.agenda.faltaram === 1,
    'um compareceu, um faltou',
  );
  conferir(
    metricas.agenda.taxaDeComparecimento === 0.5,
    'comparecimento de 50% sobre o que teve desfecho',
  );

  const linhaDaAna = metricas.conversoes.porAtendente.find(
    (l) => l.nome === 'Ana Métricas',
  );
  conferir(
    linhaDaAna?.marcadas === 2 && linhaDaAna.compareceram === 1,
    'atendente aparece com marcadas e comparecidas',
  );
  const linhaDoDentista = metricas.conversoes.porDentista.find(
    (l) => l.nome === dentista.nome,
  );
  conferir(
    linhaDoDentista?.atendidas === 1 && linhaDoDentista.faltas === 1,
    'dentista aparece com atendidas e faltas',
  );

  console.log('\nreceita e ROI (ETP12):');
  const semInvestimento = metricas.campanhas.find(
    (c) => c.campanhaId === campanhaPaga.id,
  );
  conferir(
    semInvestimento?.receita === 1200,
    `receita conta so a consulta atendida (${semInvestimento?.receita})`,
  );
  conferir(
    semInvestimento?.roi === null,
    'sem investimento informado, nao ha ROI',
  );

  const investido = await chamar<{ investimento: number }>(
    sup,
    'PATCH',
    `/campanhas/${campanhaPaga.id}`,
    { investimento: 600 },
  );
  conferir(
    investido.status === 200 && investido.corpo.investimento === 600,
    `investimento registrado (${investido.status})`,
  );

  const listaDeCampanhas = await chamar<
    { id: string; nome: string; investimento: number | null; leads: number }[]
  >(sup, 'GET', '/campanhas');
  conferir(
    listaDeCampanhas.corpo.find((c) => c.id === campanhaPaga.id)
      ?.investimento === 600,
    'lista de campanhas mostra o investimento registrado',
  );

  const comRoi = (await chamar<Metricas>(sup, 'GET', `/metricas${query}`)).corpo;
  const campanhaComRoi = comRoi.campanhas.find(
    (c) => c.campanhaId === campanhaPaga.id,
  );
  conferir(
    campanhaComRoi?.roi === 1,
    `ROI de 100% com 1200 de receita sobre 600 investidos (${campanhaComRoi?.roi})`,
  );

  console.log('\nresumo do dia (Lote 2):');
  const resumoDeHoje = await chamar<{
    dia: string;
    parcial: boolean;
    leadsNovos: number;
  }>(sup, 'GET', '/metricas/resumo-do-dia?dia=hoje');
  conferir(
    resumoDeHoje.status === 200 &&
      resumoDeHoje.corpo.parcial === true &&
      resumoDeHoje.corpo.leadsNovos >= 1,
    `resumo de hoje sai parcial e conta os leads de teste (${resumoDeHoje.status}, ${resumoDeHoje.corpo.leadsNovos})`,
  );
  const resumoDeOntem = await chamar<{ parcial: boolean }>(
    sup,
    'GET',
    '/metricas/resumo-do-dia',
  );
  conferir(
    resumoDeOntem.status === 200 && resumoDeOntem.corpo.parcial === false,
    `sem dia, resume ontem, ja fechado (${resumoDeOntem.status})`,
  );
  const resumoFuturo = await chamar(
    sup,
    'GET',
    '/metricas/resumo-do-dia?dia=2999-01-01',
  );
  conferir(
    resumoFuturo.status === 400,
    `dia que nao comecou e recusado (${resumoFuturo.status})`,
  );
  const resumoNegado = await chamar(
    atendenteToken,
    'GET',
    '/metricas/resumo-do-dia',
  );
  conferir(
    resumoNegado.status === 403,
    `atendente nao ve o resumo da supervisao (${resumoNegado.status})`,
  );

  console.log('\npermissoes (ETP12):');
  const negado = await chamar(atendenteToken, 'GET', '/metricas');
  conferir(
    negado.status === 403,
    `atendente nao ve o dashboard de gestao (${negado.status})`,
  );
  const negadoInvestimento = await chamar(
    atendenteToken,
    'PATCH',
    `/campanhas/${campanhaPaga.id}`,
    { investimento: 1 },
  );
  conferir(
    negadoInvestimento.status === 403,
    `atendente nao registra investimento (${negadoInvestimento.status})`,
  );

  console.log('\nlimpeza:');
  await prisma.cliente.deleteMany({
    where: { id: { in: [marina.id, joao.id, semCampanha.id] } },
  });
  await prisma.dentista.delete({ where: { id: dentista.id } });
  await prisma.campanha.delete({ where: { id: campanhaPaga.id } });
  await prisma.usuario.deleteMany({
    where: { email: { contains: `-${EXECUCAO}@teste.local` } },
  });
  conferir(
    (await prisma.cliente.count({ where: { id: marina.id } })) === 0,
    'dados de teste removidos',
  );
}

main()
  .catch((erro) => {
    console.error(erro);
    falhas += 1;
  })
  .finally(async () => {
    await restaurarClinica?.().catch((erro) => {
      console.error('Nao consegui restaurar o horario da clinica:', erro);
      falhas += 1;
    });
    await prisma.usuario
      .deleteMany({ where: { email: { contains: `-${EXECUCAO}@teste.local` } } })
      .catch(() => undefined);
    await prisma.$disconnect();

    console.log(
      falhas === 0
        ? '\nDashboard verificado.'
        : `\n${falhas} verificacao(oes) falharam.`,
    );
    process.exit(falhas === 0 ? 0 : 1);
  });
