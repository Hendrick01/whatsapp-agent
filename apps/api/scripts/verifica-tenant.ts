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
 * Uso:
 *
 *   docker compose exec api npm run verifica:tenant -w @whatsapp-agent/api
 */
import { ConfigService } from '@nestjs/config';
import { PrismaClient, StatusFunil } from '@prisma/client';
import { cifrar, lerChave } from '../src/cripto/cripto';
import { PrismaService } from '../src/prisma/prisma.service';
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

  // Limpeza: o cascade das FKs leva clientes, conversas e mensagens junto.
  await prisma.clinica.deleteMany({
    where: { id: { in: [clinicaA.id, clinicaB.id] } },
  });
  const sobrou = await prisma.cliente.count({
    where: { clinicaId: { in: [clinicaA.id, clinicaB.id] } },
  });
  conferir(sobrou === 0, 'limpeza removeu as clinicas de teste em cascata');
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
