/**
 * Verificacao ponta a ponta das automacoes (ETP14).
 *
 * Monta os quatro gatilhos do plano — conversa parada na fila, consulta amanha,
 * falta registrada e atendimento concluido — roda a varredura pela rota HTTP e
 * confere o que foi disparado, o que ficou marcado e o que foi corretamente
 * ignorado. Restaura os templates e apaga os dados no fim.
 *
 *   docker compose exec api npm run verifica:automacoes -w @whatsapp-agent/api
 */
import {
  Prisma,
  PrismaClient,
  StatusAgendamento,
  StatusAprovacaoMeta,
  StatusConversa,
  StatusFunil,
} from '@prisma/client';
import { abrir } from './cripto';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const EXECUCAO = Date.now().toString(36);

const prisma = new PrismaClient();

let falhas = 0;
const ok = (mensagem: string): void => console.log(`  ok   ${mensagem}`);
const falha = (mensagem: string): void => {
  falhas += 1;
  console.error(`  FALHA ${mensagem}`);
};
const conferir = (condicao: boolean, mensagem: string): void =>
  condicao ? ok(mensagem) : falha(mensagem);

interface Resultado {
  AVISO_SEM_RESPOSTA: number;
  AVISO_SUPERVISAO: number;
  RETOMAR_ORCAMENTO: number;
  LEMBRETE_DE_CONSULTA: number;
  FOLLOWUP_DE_FALTA: number;
  PESQUISA_DE_SATISFACAO: number;
  ignorados: number;
}

const horas = (quantidade: number): number => quantidade * 60 * 60 * 1000;

async function logar(): Promise<string> {
  const resposta = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: process.env.SEED_ADMIN_EMAIL ?? 'admin@clinica.local',
      senha: process.env.SEED_ADMIN_SENHA ?? 'admin12345',
    }),
  });

  if (resposta.status !== 200) {
    throw new Error(`login falhou com ${resposta.status}`);
  }

  return ((await resposta.json()) as { accessToken: string }).accessToken;
}

async function executarVarredura(token: string): Promise<Resultado> {
  const resposta = await fetch(`${BASE_URL}/api/automacoes/executar`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });

  return (await resposta.json()) as Resultado;
}

/**
 * Desde o Lote 2 o aviso de espera conta minutos de expediente. Com o horario
 * real da clinica o resultado dependeria da hora em que o script roda; durante
 * a verificacao a clinica atende o dia todo, sem feriado, e o original volta
 * no fim.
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
  const token = await logar();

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

  console.log(`Verificando as automacoes da clinica "${clinica.nome}"\n`);

  // A ETP2 exige template aprovado fora da janela de 24h. O seed cria os quatro
  // como PENDENTE (so a Meta aprova de verdade), entao aprovamos aqui e
  // devolvemos ao estado original no fim.
  const templates = await prisma.templateMensagem.findMany({
    where: { clinicaId: clinica.id },
    select: { id: true, nome: true, status: true },
  });
  const statusOriginais = new Map(templates.map((t) => [t.id, t.status]));

  await prisma.templateMensagem.updateMany({
    where: { clinicaId: clinica.id },
    data: { status: StatusAprovacaoMeta.APROVADO },
  });

  const agora = Date.now();

  // 1) Conversa parada na fila ha 20 minutos.
  const paciente = await prisma.cliente.create({
    data: {
      clinicaId: clinica.id,
      telefone: `5511940${EXECUCAO}`.slice(0, 13),
      nome: 'Paciente das Automacoes',
      tratamento: 'Implante',
    },
  });
  const conversa = await prisma.conversa.create({
    data: {
      clinicaId: clinica.id,
      clienteId: paciente.id,
      status: StatusConversa.AGUARDANDO,
      ultimaMensagemEm: new Date(agora - 20 * 60000),
      ultimaMensagemClienteEm: new Date(agora - 20 * 60000),
      // Relogio do aviso (Lote 2): o inicio da espera atual.
      esperaDesde: new Date(agora - 20 * 60000),
      naoLidas: 1,
    },
  });

  // 2) Consulta daqui a 12 horas. 3) Falta de 2 horas atras.
  // 4) Atendimento de 30 horas atras.
  const [amanha, falta, atendida] = await Promise.all([
    prisma.agendamento.create({
      data: {
        clinicaId: clinica.id,
        clienteId: paciente.id,
        conversaId: conversa.id,
        inicioEm: new Date(agora + horas(12)),
        status: StatusAgendamento.AGENDADO,
      },
    }),
    prisma.agendamento.create({
      data: {
        clinicaId: clinica.id,
        clienteId: paciente.id,
        conversaId: conversa.id,
        inicioEm: new Date(agora - horas(2)),
        status: StatusAgendamento.FALTOU,
      },
    }),
    prisma.agendamento.create({
      data: {
        clinicaId: clinica.id,
        clienteId: paciente.id,
        conversaId: conversa.id,
        inicioEm: new Date(agora - horas(30)),
        status: StatusAgendamento.ATENDIDO,
      },
    }),
  ]);

  // 5) Orcamento combinado para hoje, no calendario da clinica (Lote 2).
  const hoje = new Date().toLocaleDateString('en-CA', {
    timeZone: clinica.fusoHorario ?? 'America/Sao_Paulo',
  });
  await prisma.cliente.update({
    where: { id: paciente.id },
    data: {
      statusFunil: StatusFunil.ORCAMENTO,
      retomarEm: new Date(`${hoje}T00:00:00.000Z`),
    },
  });

  console.log('primeira varredura:');
  const primeira = await executarVarredura(token);

  conferir(
    primeira.AVISO_SEM_RESPOSTA >= 1,
    `conversa parada ha 20 min gerou aviso interno (${primeira.AVISO_SEM_RESPOSTA})`,
  );
  conferir(
    primeira.LEMBRETE_DE_CONSULTA >= 1,
    `consulta das proximas 24h recebeu lembrete (${primeira.LEMBRETE_DE_CONSULTA})`,
  );
  conferir(
    primeira.FOLLOWUP_DE_FALTA >= 1,
    `falta registrada gerou convite para remarcar (${primeira.FOLLOWUP_DE_FALTA})`,
  );
  conferir(
    primeira.PESQUISA_DE_SATISFACAO >= 1,
    `atendimento de ontem gerou pesquisa (${primeira.PESQUISA_DE_SATISFACAO})`,
  );
  conferir(
    primeira.RETOMAR_ORCAMENTO >= 1,
    `orcamento combinado para hoje avisou a equipe (${primeira.RETOMAR_ORCAMENTO})`,
  );

  console.log('\nmarcas no banco:');
  const marcados = await prisma.agendamento.findMany({
    where: { id: { in: [amanha.id, falta.id, atendida.id] } },
    select: {
      id: true,
      lembreteEnviadoEm: true,
      followupFaltaEm: true,
      pesquisaEnviadaEm: true,
    },
  });
  conferir(
    marcados.find((a) => a.id === amanha.id)?.lembreteEnviadoEm !== null,
    'lembrete ficou marcado no agendamento',
  );
  conferir(
    marcados.find((a) => a.id === falta.id)?.followupFaltaEm !== null,
    'follow-up de falta ficou marcado',
  );
  conferir(
    marcados.find((a) => a.id === atendida.id)?.pesquisaEnviadaEm !== null,
    'pesquisa ficou marcada',
  );

  const mensagens = await prisma.mensagem.findMany({
    where: { conversaId: conversa.id },
    orderBy: { criadoEm: 'asc' },
  });
  conferir(
    mensagens.filter((m) => m.tipo === 'TEMPLATE').length === 3,
    `os tres envios sairam como template aprovado (${
      mensagens.filter((m) => m.tipo === 'TEMPLATE').length
    })`,
  );
  conferir(
    mensagens.some(
      // Texto cifrado em repouso (ETP15): o cliente cru devolve o cifrado.
      (m) => m.remetente === 'SISTEMA' && abrir(m.texto)?.includes('esperando ha'),
    ),
    'aviso de fila ficou como nota interna, sem ir para o paciente',
  );

  console.log('\nsegunda varredura (idempotencia):');
  const segunda = await executarVarredura(token);
  conferir(
    segunda.AVISO_SEM_RESPOSTA === 0 &&
      segunda.AVISO_SUPERVISAO === 0 &&
      segunda.RETOMAR_ORCAMENTO === 0 &&
      segunda.LEMBRETE_DE_CONSULTA === 0 &&
      segunda.FOLLOWUP_DE_FALTA === 0 &&
      segunda.PESQUISA_DE_SATISFACAO === 0,
    `nada e reenviado na rodada seguinte (${JSON.stringify(segunda)})`,
  );

  console.log('\nsegundo degrau do aviso (Lote 2):');
  await prisma.conversa.update({
    where: { id: conversa.id },
    data: { esperaDesde: new Date(agora - 40 * 60000) },
  });
  const comSupervisao = await executarVarredura(token);
  conferir(
    comSupervisao.AVISO_SUPERVISAO >= 1 && comSupervisao.AVISO_SEM_RESPOSTA === 0,
    `espera de 40 min com a equipe ja avisada chega a supervisao (${comSupervisao.AVISO_SUPERVISAO})`,
  );

  // Resposta do atendente encerra a espera: nada mais e avisado.
  await prisma.conversa.update({
    where: { id: conversa.id },
    data: {
      esperaDesde: null,
      alertaSemRespostaEm: null,
      alertaSupervisaoEm: null,
    },
  });

  console.log('\ntemplate nao aprovado (ETP2):');
  await prisma.templateMensagem.updateMany({
    where: { clinicaId: clinica.id, nome: 'lembrete_consulta' },
    data: { status: StatusAprovacaoMeta.PENDENTE },
  });

  const outroPaciente = await prisma.cliente.create({
    data: {
      clinicaId: clinica.id,
      telefone: `5511941${EXECUCAO}`.slice(0, 13),
      nome: 'Paciente Sem Template',
    },
  });
  const outraConversa = await prisma.conversa.create({
    data: {
      clinicaId: clinica.id,
      clienteId: outroPaciente.id,
      status: StatusConversa.EM_ATENDIMENTO,
      ultimaMensagemEm: new Date(),
      ultimaMensagemClienteEm: new Date(),
    },
  });
  const semTemplate = await prisma.agendamento.create({
    data: {
      clinicaId: clinica.id,
      clienteId: outroPaciente.id,
      conversaId: outraConversa.id,
      inicioEm: new Date(agora + horas(10)),
      status: StatusAgendamento.AGENDADO,
    },
  });

  const terceira = await executarVarredura(token);
  conferir(
    terceira.LEMBRETE_DE_CONSULTA === 0 && terceira.ignorados >= 1,
    `template pendente adia o envio em vez de tentar (${JSON.stringify(terceira)})`,
  );
  conferir(
    (
      await prisma.agendamento.findUnique({
        where: { id: semTemplate.id },
        select: { lembreteEnviadoEm: true },
      })
    )?.lembreteEnviadoEm === null,
    'sem envio, o agendamento fica sem marca — dispara quando o template for aprovado',
  );

  console.log('\nregras publicadas:');
  const regras = await fetch(`${BASE_URL}/api/automacoes`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const corpo = (await regras.json()) as {
    ativas: boolean;
    regras: { nome: string; template: string | null }[];
  };
  conferir(
    corpo.regras.length === 6 && corpo.ativas === true,
    `a clinica consegue ver as seis regras ativas (${corpo.regras.length})`,
  );

  console.log('\nlimpeza:');
  await prisma.cliente.deleteMany({
    where: { id: { in: [paciente.id, outroPaciente.id] } },
  });

  for (const [id, status] of statusOriginais) {
    await prisma.templateMensagem.update({ where: { id }, data: { status } });
  }

  const restaurados = await prisma.templateMensagem.count({
    where: { clinicaId: clinica.id, status: StatusAprovacaoMeta.PENDENTE },
  });
  conferir(
    restaurados === statusOriginais.size,
    'templates voltaram ao estado original (PENDENTE)',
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
    await prisma.$disconnect();
    console.log(
      falhas === 0
        ? '\nAutomacoes verificadas.'
        : `\n${falhas} verificacao(oes) falharam.`,
    );
    process.exit(falhas === 0 ? 0 : 1);
  });
