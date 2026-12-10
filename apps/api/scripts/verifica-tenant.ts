/**
 * Verificacao de isolamento multi-tenant contra o Postgres de verdade.
 *
 * Os testes unitarios de `src/prisma/tenant.spec.ts` provam que os argumentos
 * sao reescritos; aqui provamos que o banco se comporta como esperado com esses
 * argumentos — que e o que realmente importa para o SaaS.
 *
 * Cria duas clinicas temporarias, tenta atravessar a fronteira nos dois
 * sentidos e apaga tudo no fim. Desde o Lote 8 confere tambem que cada uma
 * envia pelo proprio numero e com o proprio token (ou o da plataforma), com
 * o `MetaApiClient` de verdade e uma Graph de mentira: nada sai para a Meta.
 * Desde o Lote 9 confere o uso e custo de cada empresa no mes, contado no
 * fuso dela, sem uma empresa somar o que e da outra. Desde o Lote 10 confere
 * a importacao de outra plataforma (clientes e historico) e o lado a lado.
 * Uso:
 *
 *   docker compose exec api npm run verifica:tenant -w @whatsapp-agent/api
 */
import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, PrismaClient, StatusFunil } from '@prisma/client';
import { AuditoriaService } from '../src/auditoria/auditoria.service';
import { cifrar, lerChave } from '../src/cripto/cripto';
import { ImportacaoService } from '../src/importacao/importacao.service';
import { planilhaDoUso } from '../src/plataforma/planilha-do-uso';
import { UsoDaPlataformaService } from '../src/plataforma/uso.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { RecursosService } from '../src/recursos/recursos.service';
import {
  ErroDeEscopoDeClinica,
  escoparPorClinica,
  paraManutencao,
} from '../src/prisma/tenant';
import { CredenciaisMetaService } from '../src/whatsapp/credenciais-meta.service';
import { MetaApiClient } from '../src/whatsapp/meta-api.client';

const prisma = new PrismaClient();
// Desde a Fase 14 o cliente escopado tambem cifra os campos sensiveis (ETP15),
// entao precisa da chave. Aqui usamos a mesma do ambiente.
const CHAVE = lerChave(
  process.env.CRIPTO_CHAVE ?? 'ZGVzZW52b2x2aW1lbnRvLWNoYXZlLWxvY2FsLTMyYnk=',
);
const SUFIXO = `verifica-tenant-${Date.now()}`;

let falhas = 0;

const ok = (mensagem: string): void => console.log(`  ok   ${mensagem}`);
const falha = (mensagem: string): void => {
  falhas += 1;
  console.error(`  FALHA ${mensagem}`);
};

function conferir(condicao: boolean, mensagem: string): void {
  if (condicao) {
    ok(mensagem);
  } else {
    falha(mensagem);
  }
}

async function esperaErro(
  rotulo: string,
  acao: () => Promise<unknown>,
): Promise<void> {
  try {
    await acao();
    falha(`${rotulo} — a operacao deveria ter falhado e nao falhou`);
  } catch {
    ok(rotulo);
  }
}

async function main(): Promise<void> {
  const clinicaA = await prisma.clinica.create({
    data: { nome: `Clinica A ${SUFIXO}`, slug: `a-${SUFIXO}` },
  });
  const clinicaB = await prisma.clinica.create({
    data: { nome: `Clinica B ${SUFIXO}`, slug: `b-${SUFIXO}` },
  });

  const a = escoparPorClinica(prisma, clinicaA.id, CHAVE);
  const b = escoparPorClinica(prisma, clinicaB.id, CHAVE);

  console.log('\ncriacao:');
  const clienteA = await a.cliente.create({
    data: {
      clinicaId: clinicaA.id,
      nome: 'Paciente A',
      telefone: `5511${Date.now()}`.slice(0, 13),
    },
  });
  conferir(
    clienteA.clinicaId === clinicaA.id,
    'create com o clinicaId do escopo e aceito',
  );

  // Sem os tipos do Prisma no caminho (o que acontece em qualquer chamada
  // dinamica), a extension ainda preenche o clinicaId sozinha.
  const semTipos = a.cliente as unknown as {
    create: (args: {
      data: Record<string, unknown>;
    }) => Promise<{ id: string; clinicaId: string }>;
  };
  const clienteImplicito = await semTipos.create({
    data: { nome: 'Paciente sem clinicaId', telefone: `5521${Date.now()}`.slice(0, 13) },
  });
  conferir(
    clienteImplicito.clinicaId === clinicaA.id,
    'create sem clinicaId explicito recebe o do escopo em runtime',
  );
  conferir(
    clienteA.origem === 'Orgânico',
    `origem default e "Orgânico" (veio "${clienteA.origem}")`,
  );
  conferir(
    clienteA.statusFunil === StatusFunil.NOVO_LEAD,
    'status inicial do funil e NOVO_LEAD',
  );

  console.log('\nleitura:');
  conferir(
    (await b.cliente.findMany()).every((c) => c.id !== clienteA.id),
    'findMany da clinica B nao devolve o cliente da clinica A',
  );
  conferir(
    (await b.cliente.findUnique({ where: { id: clienteA.id } })) === null,
    'findUnique por id de outra clinica devolve null',
  );
  conferir(
    (await b.cliente.count()) === 0,
    'count da clinica B ignora os registros da clinica A',
  );
  conferir(
    (await a.cliente.findUnique({ where: { id: clienteA.id } })) !== null,
    'a propria clinica continua enxergando seu cliente',
  );

  console.log('\nescrita:');
  await esperaErro(
    'update de registro de outra clinica falha (P2025)',
    () =>
      b.cliente.update({
        where: { id: clienteA.id },
        data: { nome: 'invadido' },
      }),
  );
  await esperaErro(
    'delete de registro de outra clinica falha (P2025)',
    () => b.cliente.delete({ where: { id: clienteA.id } }),
  );

  // Lido pelo cliente escopado, que decifra: desde a Fase 14 o `nome` esta
  // cifrado em repouso (ETP15) e o cliente cru devolveria o texto cifrado.
  const depois = await a.cliente.findUnique({ where: { id: clienteA.id } });
  conferir(
    depois?.nome === 'Paciente A',
    'o registro da clinica A segue intacto depois das tentativas',
  );

  console.log('\ncriptografia em repouso (ETP15):');
  const cru = await prisma.cliente.findUnique({ where: { id: clienteA.id } });
  conferir(
    cru?.nome?.startsWith('enc:v1:') === true,
    'o nome esta cifrado na coluna: um dump do banco nao devolve o paciente',
  );
  conferir(
    cru?.telefone === clienteA.telefone,
    'o telefone segue em claro, como decidido (chave de busca do webhook)',
  );

  console.log('\nerros de programacao:');
  try {
    await a.cliente.create({
      data: { clinicaId: clinicaB.id, telefone: '5511000000000' },
    });
    falha('create com clinicaId de outra clinica deveria ter sido recusado');
  } catch (erro) {
    conferir(
      erro instanceof ErroDeEscopoDeClinica,
      'create com clinicaId de outra clinica lanca ErroDeEscopoDeClinica',
    );
  }

  try {
    await a.cliente.update({
      where: { id: clienteA.id },
      data: { clinicaId: clinicaB.id },
    });
    falha('mover registro para outra clinica deveria ter sido recusado');
  } catch (erro) {
    conferir(
      erro instanceof ErroDeEscopoDeClinica,
      'mover registro para outra clinica lanca ErroDeEscopoDeClinica',
    );
  }

  console.log('\nrelacoes:');
  const conversa = await a.conversa.create({
    data: { clinicaId: clinicaA.id, clienteId: clienteA.id, naoLidas: 1 },
  });
  await a.mensagem.create({
    data: {
      clinicaId: clinicaA.id,
      conversaId: conversa.id,
      remetente: 'CLIENTE',
      texto: 'ola',
      waMessageId: `wamid.${SUFIXO}`,
    },
  });
  conferir(
    (await a.mensagem.count({ where: { conversaId: conversa.id } })) === 1,
    'mensagem criada na conversa da propria clinica',
  );
  await esperaErro(
    'wa_message_id repetido e recusado (idempotencia do webhook da ETP5)',
    () =>
      a.mensagem.create({
        data: {
          clinicaId: clinicaA.id,
          conversaId: conversa.id,
          remetente: 'CLIENTE',
          texto: 'duplicada',
          waMessageId: `wamid.${SUFIXO}`,
        },
      }),
  );
  conferir(
    (await b.mensagem.count()) === 0,
    'mensagens nao vazam para a clinica B',
  );

  console.log('\nWhatsApp por empresa (Lote 8):');
  const numeroA = `8${Date.now()}`.slice(0, 15);
  const numeroB = `7${Date.now()}`.slice(0, 15);
  const TOKEN_DA_PLATAFORMA = 'token-da-plataforma-verifica';
  const TOKEN_DA_B = 'token-proprio-da-b-verifica';

  // Pelo cliente cru, que nao cifra: o token da B entra cifrado aqui, como a
  // extension gravaria pela area Plataforma.
  await prisma.clinica.update({
    where: { id: clinicaA.id },
    data: { metaPhoneNumberId: numeroA },
  });
  await prisma.clinica.update({
    where: { id: clinicaB.id },
    data: {
      metaPhoneNumberId: numeroB,
      metaAccessToken: cifrar(TOKEN_DA_B, CHAVE),
    },
  });

  const enviados: { url: string; token: string }[] = [];
  const graphDeMentira = (async (url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    enviados.push({ url, token: headers.Authorization ?? '' });

    return new Response(
      JSON.stringify({ messages: [{ id: `wamid.verifica-${enviados.length}` }] }),
      { status: 200 },
    );
  }) as typeof fetch;
  const config = {
    getOrThrow: () => ({ accessToken: TOKEN_DA_PLATAFORMA }),
  } as unknown as ConfigService;
  const meta = new MetaApiClient(
    config,
    graphDeMentira,
    new CredenciaisMetaService(
      { paraManutencao: () => paraManutencao(prisma, CHAVE) } as unknown as PrismaService,
      config,
    ),
  );

  await meta.enviarTexto(clinicaA.id, '5511900000001', 'da A');
  await meta.enviarTexto(clinicaB.id, '5511900000001', 'da B');
  conferir(
    enviados[0]?.url.endsWith(`/${numeroA}/messages`) &&
      enviados[0]?.token === `Bearer ${TOKEN_DA_PLATAFORMA}`,
    'a clinica A envia pelo numero dela, com o token da plataforma',
  );
  conferir(
    enviados[1]?.url.endsWith(`/${numeroB}/messages`) &&
      enviados[1]?.token === `Bearer ${TOKEN_DA_B}`,
    'a clinica B envia pelo numero dela, com o token proprio decifrado',
  );

  await esperaErro(
    'o numero da clinica A nao pode ser ligado na clinica B (unico)',
    () =>
      prisma.clinica.update({
        where: { id: clinicaB.id },
        data: { metaPhoneNumberId: numeroA },
      }),
  );

  await prisma.clinica.update({
    where: { id: clinicaB.id },
    data: { ativa: false },
  });
  await esperaErro('a clinica B desativada nao envia nada', () =>
    meta.enviarTexto(clinicaB.id, '5511900000001', 'nao sai'),
  );
  conferir(enviados.length === 2, 'a recusa veio antes de chamar a Graph');

  await verificarUsoPorEmpresa(clinicaA.id, clinicaB.id);
  await verificarImportacao(clinicaA.id, clinicaB.id);

  // Limpeza: o cascade das FKs leva clientes, conversas e mensagens junto.
  await prisma.clinica.deleteMany({
    where: { id: { in: [clinicaA.id, clinicaB.id] } },
  });
  const sobrou = await prisma.cliente.count({
    where: { clinicaId: { in: [clinicaA.id, clinicaB.id] } },
  });
  conferir(sobrou === 0, 'limpeza removeu as clinicas de teste em cascata');
}

/**
 * Uso e custo por empresa (Lote 9). A clinica A fica em Sao Paulo (UTC-3) e a
 * B em Manaus (UTC-4): o instante 2030-03-01T03:30Z ja e marco em Sao Paulo e
 * ainda e fevereiro em Manaus. Marco de 2030 fica longe de qualquer dado das
 * secoes anteriores, que usam o relogio de agora.
 */
async function verificarUsoPorEmpresa(
  idA: string,
  idB: string,
): Promise<void> {
  console.log('\nUso e custo por empresa (Lote 9):');

  await prisma.clinica.update({
    where: { id: idB },
    data: { fusoHorario: 'America/Manaus', tetoCustoMetaMes: 0.01 },
  });

  const t = (iso: string) => new Date(iso);
  const conversaEm = async (clinicaId: string, criadoEm: Date) => {
    const cliente = await prisma.cliente.create({
      data: { clinicaId, telefone: `55119${Date.now()}`.slice(0, 13) },
    });

    return prisma.conversa.create({
      data: { clinicaId, clienteId: cliente.id, criadoEm },
    });
  };

  type NovaMensagem = Omit<
    Prisma.MensagemCreateManyInput,
    'clinicaId' | 'conversaId'
  >;
  const mensagensEm = (
    conversa: { id: string; clinicaId: string },
    mensagens: NovaMensagem[],
  ) =>
    prisma.mensagem.createMany({
      data: mensagens.map((m) => ({
        ...m,
        clinicaId: conversa.clinicaId,
        conversaId: conversa.id,
      })),
    });

  const conversaA = await conversaEm(idA, t('2030-03-01T03:30:00Z'));
  await mensagensEm(conversaA, [
    { remetente: 'CLIENTE', enviadaEm: t('2030-03-01T03:30:00Z') },
    {
      remetente: 'SISTEMA',
      statusEntrega: 'ENTREGUE',
      cobrancaCategoria: 'marketing',
      cobrada: true,
      enviadaEm: t('2030-03-10T12:00:00Z'),
    },
    // 23:30 do dia 28 em Sao Paulo: ainda fevereiro.
    {
      remetente: 'BOT',
      statusEntrega: 'LIDA',
      cobrancaCategoria: 'service',
      cobrada: false,
      enviadaEm: t('2030-03-01T02:30:00Z'),
    },
  ]);

  // 23:30 do dia 28 em Manaus: fevereiro para a B.
  const conversaB = await conversaEm(idB, t('2030-03-01T03:30:00Z'));
  await mensagensEm(conversaB, [
    { remetente: 'CLIENTE', enviadaEm: t('2030-03-01T03:30:00Z') },
    {
      remetente: 'SISTEMA',
      statusEntrega: 'ENTREGUE',
      cobrancaCategoria: 'utility',
      cobrada: true,
      enviadaEm: t('2030-03-01T04:30:00Z'),
    },
    // Aceita pela Meta e ainda sem o pricing do callback.
    {
      remetente: 'BOT',
      statusEntrega: 'ENVIADA',
      enviadaEm: t('2030-03-05T12:00:00Z'),
    },
  ]);

  const uso = new UsoDaPlataformaService(
    prisma as unknown as PrismaService,
    {
      getOrThrow: () => ({
        precos: { marketing: 0.32, utility: 0.035 },
        alertaMensal: 1,
      }),
    } as unknown as ConfigService,
  );

  const marco = await uso.doMes('2030-03');
  const aMarco = marco.empresas.find((e) => e.id === idA);
  const bMarco = marco.empresas.find((e) => e.id === idB);
  conferir(
    aMarco?.conversas === 1 &&
      aMarco.mensagens.recebidas === 1 &&
      aMarco.mensagens.enviadas === 1 &&
      aMarco.custo.cobradas === 1 &&
      aMarco.custo.gratuitas === 0 &&
      aMarco.custo.total === 0.32,
    'marco da A (Sao Paulo): a conversa da virada, 1 marketing, R$ 0,32',
  );
  conferir(
    bMarco?.conversas === 0 &&
      bMarco.mensagens.recebidas === 0 &&
      bMarco.mensagens.enviadas === 2 &&
      bMarco.custo.cobradas === 1 &&
      bMarco.custo.aguardandoMeta === 1 &&
      bMarco.custo.total === 0.04,
    'marco da B (Manaus): a conversa das 23:30 ficou em fevereiro; 1 utility e 1 aguardando a Meta',
  );
  conferir(
    aMarco?.teto.valor === 1 &&
      !aMarco.teto.proprio &&
      !aMarco.teto.acima &&
      bMarco?.teto.valor === 0.01 &&
      bMarco.teto.proprio &&
      bMarco.teto.acima,
    'cada empresa contra o proprio teto: A no padrao, B no dela e acima',
  );
  conferir(
    bMarco?.ativa === false,
    'empresa desativada continua no uso do mes, para a cobranca',
  );

  const fevereiro = await uso.doMes('2030-02');
  const aFev = fevereiro.empresas.find((e) => e.id === idA);
  const bFev = fevereiro.empresas.find((e) => e.id === idB);
  conferir(
    aFev?.conversas === 0 &&
      aFev.custo.gratuitas === 1 &&
      bFev?.conversas === 1 &&
      bFev.mensagens.recebidas === 1 &&
      bFev.periodo.de.toISOString() === '2030-02-01T04:00:00.000Z',
    'fevereiro pega o que veio antes da virada de cada uma',
  );

  const linhas = planilhaDoUso(marco).split('\r\n');
  conferir(
    linhas.some((l) => l.startsWith(`2030-03;Clinica A ${SUFIXO};`)) &&
      linhas.some(
        (l) =>
          l.startsWith(`2030-03;Clinica B ${SUFIXO};`) &&
          l.includes(';Desativada;America/Manaus;'),
      ),
    'a planilha de marco traz uma linha para cada empresa',
  );
}

/**
 * Importacao de outra plataforma e lado a lado (Lote 10), com o servico de
 * verdade sobre o banco de verdade: cada empresa importa e desfaz so o que e
 * dela, e o que veio da planilha fica cifrado no banco.
 */
async function verificarImportacao(idA: string, idB: string): Promise<void> {
  console.log('\nImportacao de outra plataforma e lado a lado (Lote 10):');

  const escopado = {
    clinica: prisma.clinica,
    paraClinica: (id: string) => escoparPorClinica(prisma, id, CHAVE),
  } as unknown as PrismaService;
  // A trilha de verdade exige um usuario de verdade: aqui ela so anota.
  const trilha: string[] = [];
  const importacao = new ImportacaoService(
    escopado,
    {
      registrar: async ({ acao }: { acao: string }) => {
        trilha.push(acao);
      },
    } as unknown as AuditoriaService,
    {
      getOrThrow: () => ({
        retencaoLeadMeses: 24,
        retencaoPacienteMeses: 60,
        retencaoRecusaDias: 30,
      }),
    } as unknown as ConfigService,
  );
  const telefone = '5598991234567';
  const clientes = [
    'Nome;Celular;Etiquetas',
    `Cliente Importada;(98) 99123-4567;Veio-${SUFIXO}`,
  ].join('\r\n');
  const historico = [
    'Telefone;Data;De;Texto',
    '(98) 99123-4567;01/12/2026 10:00;Cliente;Mensagem da outra plataforma',
    '(98) 99123-4567;01/12/2026 10:05;Carla;Resposta de la',
  ].join('\r\n');
  const opcoes = { origem: 'Verificacao', agora: new Date('2026-12-09T12:00:00Z') };

  const deA = await importacao.importar(
    idA,
    { clientes, historico },
    { ...opcoes, simular: false },
  );
  conferir(
    deA.resumo.clientes.novos === 1 && deA.resumo.historico.importadas === 2,
    'a empresa A importa 1 cliente e 2 mensagens do historico',
  );

  const [bruto] = await prisma.$queryRaw<Array<{ nome: string; texto: string }>>`
    SELECT c.nome, m.texto FROM clientes c
    JOIN mensagens_importadas m ON m.cliente_id = c.id
    WHERE c.clinica_id = ${idA}::uuid LIMIT 1`;
  conferir(
    bruto?.nome.startsWith('enc:') && bruto.texto.startsWith('enc:'),
    'nome e texto do historico ficam cifrados no banco',
  );

  const b = escoparPorClinica(prisma, idB, CHAVE);
  conferir(
    (await b.cliente.count({ where: { telefone } })) === 0 &&
      (await b.mensagemImportada.count()) === 0,
    'a empresa B nao ve o cliente nem o historico importados pela A',
  );

  const deB = await importacao.importar(
    idB,
    { clientes },
    { ...opcoes, simular: false },
  );
  conferir(
    deB.resumo.clientes.novos === 1,
    'o mesmo telefone vira um cliente novo na B, sem achar o da A',
  );

  try {
    await importacao.desfazer(idB, deA.importacaoId!, {
      id: 'verificacao',
      email: 'verificacao@local',
      papel: 'ADMIN',
    });
    falha('a B desfez a importacao da A');
  } catch (erro) {
    conferir(
      erro instanceof NotFoundException,
      'a B nao acha (nem desfaz) a importacao da A',
    );
  }

  const desfeita = await importacao.desfazer(idA, deA.importacaoId!, {
    id: 'verificacao',
    email: 'verificacao@local',
    papel: 'ADMIN',
  });
  const a = escoparPorClinica(prisma, idA, CHAVE);
  conferir(
    desfeita.clientesRemovidos === 1 &&
      desfeita.mensagensRemovidas === 2 &&
      desfeita.etiquetasRemovidas === 1 &&
      (await a.cliente.count({ where: { telefone } })) === 0,
    'desfazer na A tira o cliente, o historico e a etiqueta que ela criou',
  );
  conferir(
    (await b.cliente.count({ where: { telefone } })) === 1,
    'o cliente importado pela B continua la',
  );
  conferir(
    trilha.join(' | ') ===
      'Importação de outra plataforma | Importação de outra plataforma | Importação desfeita',
    'as duas importacoes e o desfazer entram na trilha',
  );

  // A B ja esta desativada (e desativada ja sai das varreduras): o lado a
  // lado e conferido na A, que segue ativa.
  const recursos = new RecursosService(prisma as unknown as PrismaService);
  const antes = await recursos.clinicasSem('automacoes');
  await prisma.clinica.update({
    where: { id: idA },
    data: { ladoALadoDesde: new Date() },
  });
  const depois = await recursos.clinicasSem('automacoes');
  conferir(
    !antes.includes(idA) &&
      depois.includes(idA) &&
      (await recursos.ladoALado(idA)) &&
      !(await recursos.ladoALado(idB)),
    'ligar o lado a lado tira a empresa das automacoes',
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
        ? '\nIsolamento por clinica verificado.'
        : `\n${falhas} verificacao(oes) falharam.`,
    );
    process.exit(falhas === 0 ? 0 : 1);
  });
