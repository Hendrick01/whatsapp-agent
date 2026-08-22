/**
 * Verificacao ponta a ponta da midia recebida (Fase 15).
 *
 * O buraco que esta parte fechou existia desde a Fase 4: o webhook so entrega um
 * `media_id`, o painel mostrava o nome do arquivo e nada mais, e paciente que
 * manda foto do dente — que e metade do primeiro contato de uma clinica —
 * ficava invisivel.
 *
 * O que so este script alcanca: que o webhook assinado gera o job, que o job
 * grava o arquivo no volume, que a API entrega esse arquivo **so** para quem tem
 * sessao na clinica certa, e que a anonimizacao da ETP15 apaga o arquivo do
 * disco — sem isso ela limparia as colunas e deixaria a foto do paciente no
 * servidor, o que seria anonimizacao de fachada.
 *
 * Roda dentro do container da API, que e quem enxerga o volume de midia.
 *
 *   docker compose exec api npm run verifica:midia -w @whatsapp-agent/api
 */
import { PapelUsuario, PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assinarPayload, HEADER_ASSINATURA } from '../src/whatsapp/assinatura';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const APP_SECRET = process.env.META_APP_SECRET ?? '';
const PASTA_MIDIA = process.env.MIDIA_DIR ?? '/var/lib/whatsapp-agent/midia';
const EXECUCAO = Date.now().toString(36);
const SENHA = 'verifica-midia-12345';
const TELEFONE = '5511987655000';
const WAMID = `wamid.MIDIA-${EXECUCAO}`;
const MEDIA_ID = `media-${EXECUCAO}`;

const prisma = new PrismaClient();

let falhas = 0;
const ok = (mensagem: string): void => console.log(`  ok   ${mensagem}`);
const falha = (mensagem: string): void => {
  falhas += 1;
  console.error(`  FALHA ${mensagem}`);
};
const conferir = (condicao: boolean, mensagem: string): void =>
  condicao ? ok(mensagem) : falha(mensagem);

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function logar(email: string, senha: string): Promise<string> {
  const resposta = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha }),
  });
  const corpo = (await resposta.json().catch(() => ({}))) as {
    accessToken?: string;
  };

  return corpo.accessToken ?? '';
}

/** POST assinado, como a Cloud API faz. */
async function enviarWebhook(payload: unknown): Promise<number> {
  const corpo = JSON.stringify(payload);
  const resposta = await fetch(`${BASE_URL}/api/webhooks/whatsapp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      [HEADER_ASSINATURA]: assinarPayload(corpo, APP_SECRET),
    },
    body: corpo,
  });

  return resposta.status;
}

function eventoDeImagem(phoneNumberId: string) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-teste',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '5511999999999',
                phone_number_id: phoneNumberId,
              },
              contacts: [
                { wa_id: TELEFONE, profile: { name: 'Paciente da Midia' } },
              ],
              messages: [
                {
                  id: WAMID,
                  from: TELEFONE,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: 'image',
                  image: {
                    id: MEDIA_ID,
                    mime_type: 'image/jpeg',
                    sha256: 'abc123',
                    caption: 'foto do meu dente',
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

async function main(): Promise<void> {
  if (!APP_SECRET) {
    console.error('META_APP_SECRET vazio: o webhook responderia 503.');
    process.exit(1);
  }

  const clinica = await prisma.clinica.findFirstOrThrow({
    where: { ativa: true, metaPhoneNumberId: { not: null } },
  });

  // --- ingestao -------------------------------------------------------------
  console.log('\nwebhook com imagem:');
  const status = await enviarWebhook(
    eventoDeImagem(clinica.metaPhoneNumberId as string),
  );
  conferir(status === 200, `o webhook assinado foi aceito (${status})`);

  let mensagem: { id: string; arquivoUrl: string | null; arquivoMime: string | null } | null =
    null;

  // A fila e assincrona de proposito: baixar dentro do webhook faria a Meta
  // reenviar a mensagem em conexao lenta.
  for (let tentativa = 0; tentativa < 30; tentativa += 1) {
    await esperar(500);
    mensagem = await prisma.mensagem.findUnique({
      where: { waMessageId: WAMID },
      select: { id: true, arquivoUrl: true, arquivoMime: true },
    });

    if (mensagem?.arquivoUrl) {
      break;
    }
  }

  if (!mensagem) {
    falha('a mensagem com imagem nao chegou ao banco');
    return;
  }

  conferir(
    mensagem.arquivoUrl !== null,
    'a fila baixou o arquivo e apontou a mensagem para ele',
  );
  conferir(
    (mensagem.arquivoUrl ?? '').startsWith(`${clinica.id}/`),
    'o arquivo mora na pasta da clinica (separavel quando virar SaaS)',
  );
  conferir(
    !(mensagem.arquivoUrl ?? '').startsWith('/'),
    'o banco guarda caminho relativo: mudar MIDIA_DIR nao invalida o recebido',
  );

  const caminho = join(PASTA_MIDIA, mensagem.arquivoUrl as string);
  await access(caminho);
  ok('o arquivo existe no volume');

  // --- entrega --------------------------------------------------------------
  console.log('\nentrega pela API:');

  const admin = await logar(
    process.env.SEED_ADMIN_EMAIL ?? 'admin@clinica.local',
    process.env.SEED_ADMIN_SENHA ?? 'admin12345',
  );

  const semSessao = await fetch(
    `${BASE_URL}/api/mensagens/${mensagem.id}/arquivo`,
  );
  conferir(
    semSessao.status === 401,
    'sem sessao nao ha arquivo (401): midia e prontuario, nao link publico',
  );

  const comSessao = await fetch(
    `${BASE_URL}/api/mensagens/${mensagem.id}/arquivo`,
    { headers: { Authorization: `Bearer ${admin}` } },
  );
  const conteudo = Buffer.from(await comSessao.arrayBuffer());
  const noDisco = await readFile(caminho);

  conferir(comSessao.status === 200, 'com sessao a API entrega o arquivo (200)');
  conferir(
    conteudo.equals(noDisco),
    'o que a API entrega e byte a byte o que esta no disco',
  );
  conferir(
    (comSessao.headers.get('cache-control') ?? '').includes('private'),
    'a resposta pede cache privado, nao compartilhado',
  );

  // --- isolamento entre clinicas -------------------------------------------
  console.log('\nisolamento:');
  const vizinha = await prisma.clinica.create({
    data: { nome: `Vizinha ${EXECUCAO}`, slug: `vizinha-${EXECUCAO}` },
  });
  const emailVizinho = `vizinho-${EXECUCAO}@teste.local`;
  await prisma.usuario.create({
    data: {
      clinicaId: vizinha.id,
      nome: `Vizinho ${EXECUCAO}`,
      email: emailVizinho,
      senhaHash: await bcrypt.hash(SENHA, 10),
      papel: PapelUsuario.ADMIN,
    },
  });

  const tokenVizinho = await logar(emailVizinho, SENHA);
  const deOutraClinica = await fetch(
    `${BASE_URL}/api/mensagens/${mensagem.id}/arquivo`,
    { headers: { Authorization: `Bearer ${tokenVizinho}` } },
  );
  conferir(
    deOutraClinica.status === 404,
    'admin de outra clinica recebe 404, e nao o arquivo',
  );

  const emailDentista = `dentista-midia-${EXECUCAO}@teste.local`;
  await prisma.usuario.create({
    data: {
      clinicaId: clinica.id,
      nome: `Dentista ${EXECUCAO}`,
      email: emailDentista,
      senhaHash: await bcrypt.hash(SENHA, 10),
      papel: PapelUsuario.DENTISTA,
    },
  });
  const tokenDentista = await logar(emailDentista, SENHA);
  const comoDentista = await fetch(
    `${BASE_URL}/api/mensagens/${mensagem.id}/arquivo`,
    { headers: { Authorization: `Bearer ${tokenDentista}` } },
  );
  conferir(
    comoDentista.status === 403,
    'dentista nao alcanca a midia, como no resto do atendimento (403)',
  );

  // --- anonimizacao (ETP15) -------------------------------------------------
  console.log('\nanonimizacao apaga o arquivo:');
  const cliente = await prisma.cliente.findFirstOrThrow({
    where: { clinicaId: clinica.id, telefone: TELEFONE },
  });

  const apagar = await fetch(`${BASE_URL}/api/lgpd/clientes/${cliente.id}`, {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${admin}`,
    },
    body: JSON.stringify({ motivo: 'verificacao automatizada da Fase 15' }),
  });
  conferir(apagar.status < 300, `o pedido de esquecimento foi aceito (${apagar.status})`);

  const sumiu = await access(caminho).then(
    () => false,
    () => true,
  );
  conferir(
    sumiu,
    'o arquivo saiu do disco: sem isso a anonimizacao seria so de fachada',
  );

  // --- limpeza --------------------------------------------------------------
  console.log('\nlimpeza:');
  await prisma.usuario.deleteMany({
    where: { email: { in: [emailVizinho, emailDentista] } },
  });
  await prisma.clinica.delete({ where: { id: vizinha.id } });
  await prisma.cliente.delete({ where: { id: cliente.id } });
  await prisma.webhookEvento.deleteMany({
    where: { chaveDedup: { contains: WAMID } },
  });
  ok('clinica vizinha, usuarios e cliente de teste removidos');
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

    console.log('\nMidia recebida verificada.');
  });
