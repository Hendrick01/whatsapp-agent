/**
 * Verificacao ponta a ponta do endurecimento de LGPD (ETP15, Fase 14).
 *
 * Confere contra a API e o Postgres de verdade as cinco coisas que a etapa pede
 * e que os testes unitarios so provam em pedacos:
 *
 *   1. o refresh token viaja em cookie httpOnly e nao no corpo;
 *   2. a trilha de auditoria registra a escrita e nunca o valor do dado;
 *   3. o 2FA barra o login antes do codigo e passa depois dele;
 *   4. a politica de retencao anonimiza quem passou do prazo e poupa quem nao;
 *   5. o acesso de manutencao nasce com prazo, e vencido nao loga mais;
 *   6. a copia dos dados a pedido do titular (Lote 11): a busca acha a
 *      pessoa so na propria empresa, o .zip sai com tudo decifrado e a foto,
 *      a entrega fica na trilha com o motivo, e depois da exclusao nao ha
 *      mais copia a entregar.
 *
 *   docker compose exec api npm run verifica:lgpd -w @whatsapp-agent/api
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import {
  PapelUsuario,
  PrismaClient,
  RemetenteMensagem,
  StatusAgendamento,
  StatusConversa,
  TipoMensagem,
} from '@prisma/client';
import { gerarHashSenha } from '../src/auth/senha';
import { codigoTotp, gerarSegredoTotp } from '../src/auth/totp';
import { fechar } from './cripto';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const EXECUCAO = Date.now().toString(36);
/** Sufixo numerico para montar telefones de teste validos (o DDD e lido deles). */
const DIGITOS = String(Date.now()).slice(-9);
const prisma = new PrismaClient();

let falhas = 0;
const ok = (mensagem: string): void => console.log(`  ok   ${mensagem}`);
const falha = (mensagem: string): void => {
  falhas += 1;
  console.error(`  FALHA ${mensagem}`);
};
const conferir = (condicao: boolean, mensagem: string): void =>
  condicao ? ok(mensagem) : falha(mensagem);

const dias = (quantidade: number): number => quantidade * 24 * 60 * 60 * 1000;

/**
 * A trilha e gravada fora do caminho da resposta de proposito (falhar ao
 * auditar nao pode derrubar o atendimento), entao contar logo depois do fetch
 * corre com o proprio insert. Aqui esperamos ate um segundo pelo registro.
 */
async function aguardar(
  condicao: () => Promise<boolean>,
  tentativas = 20,
): Promise<boolean> {
  for (let i = 0; i < tentativas; i += 1) {
    if (await condicao()) {
      return true;
    }

    await new Promise((resolver) => setTimeout(resolver, 50));
  }

  return false;
}

interface Login {
  token: string;
  cookie: string | null;
  corpo: Record<string, unknown>;
  status: number;
}

async function login(email: string, senha: string): Promise<Login> {
  const resposta = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, senha }),
  });

  const corpo = (await resposta.json().catch(() => ({}))) as Record<
    string,
    unknown
  >;

  return {
    token: (corpo.accessToken as string) ?? '',
    cookie: resposta.headers.get('set-cookie'),
    corpo,
    status: resposta.status,
  };
}

/** Le um .zip pelo diretorio central, como os descompactadores (Lote 11). */
function lerZip(zip: Buffer): Record<string, Buffer> {
  const fim = zip.length - 22;
  const arquivos: Record<string, Buffer> = {};
  let central = zip.readUInt32LE(fim + 16);

  for (let i = 0; i < zip.readUInt16LE(fim + 10); i++) {
    const metodo = zip.readUInt16LE(central + 10);
    const tamanho = zip.readUInt32LE(central + 20);
    const tamanhoDoNome = zip.readUInt16LE(central + 28);
    const nome = zip.toString('utf8', central + 46, central + 46 + tamanhoDoNome);
    const local = zip.readUInt32LE(central + 42);
    const inicio = local + 30 + zip.readUInt16LE(local + 26);
    const dados = zip.subarray(inicio, inicio + tamanho);

    arquivos[nome] = metodo === 8 ? inflateRawSync(dados) : Buffer.from(dados);
    central += 46 + tamanhoDoNome;
  }

  return arquivos;
}

const comToken = (token: string) => ({
  'Content-Type': 'application/json',
  Authorization: `Bearer ${token}`,
});

async function main(): Promise<void> {
  const admin = {
    email: process.env.SEED_ADMIN_EMAIL ?? 'admin@clinica.local',
    senha: process.env.SEED_ADMIN_SENHA ?? 'admin12345',
  };

  console.log('\nsessao em cookie httpOnly:');
  const sessao = await login(admin.email, admin.senha);
  conferir(sessao.status === 200, 'login do admin do seed responde 200');
  conferir(
    sessao.corpo.refreshToken === undefined,
    'o refresh token nao volta no corpo da resposta',
  );
  conferir(
    sessao.cookie?.includes('refresh_token=') === true,
    'o refresh token volta em cookie',
  );
  conferir(
    sessao.cookie?.toLowerCase().includes('httponly') === true,
    'o cookie e httpOnly: JavaScript da pagina nao le mais o refresh token',
  );
  conferir(
    sessao.cookie?.includes('Path=/api/auth') === true,
    'o cookie so viaja nas rotas de autenticacao',
  );

  const clinica = await prisma.clinica.findFirstOrThrow({ where: { ativa: true } });

  // --- trilha de auditoria -------------------------------------------------
  console.log('\ntrilha de auditoria:');
  const cliente = await prisma.cliente.create({
    data: {
      clinicaId: clinica.id,
      telefone: `5511${DIGITOS}`,
      nome: fechar(`Paciente LGPD ${EXECUCAO}`),
      consentimentoEm: new Date(),
    },
  });
  const conversa = await prisma.conversa.create({
    data: {
      clinicaId: clinica.id,
      clienteId: cliente.id,
      status: StatusConversa.AGUARDANDO,
      ultimaMensagemEm: new Date(),
    },
  });

  const antes = await prisma.logAuditoria.count({
    where: { clinicaId: clinica.id },
  });

  const patch = await fetch(
    `${BASE_URL}/api/conversas/${conversa.id}/cliente`,
    {
      method: 'PATCH',
      headers: comToken(sessao.token),
      body: JSON.stringify({ observacoes: `Dor no siso ${EXECUCAO}` }),
    },
  );
  conferir(patch.status === 200, 'edicao do cadastro responde 200');

  conferir(
    await aguardar(
      async () =>
        (await prisma.logAuditoria.count({ where: { clinicaId: clinica.id } })) >
        antes,
    ),
    'a escrita entrou na trilha',
  );

  const registro = await prisma.logAuditoria.findFirst({
    where: { clinicaId: clinica.id },
    orderBy: { criadoEm: 'desc' },
  });
  conferir(
    registro?.usuarioEmail === admin.email && registro.statusHttp === 200,
    'a trilha registra quem fez e com que resultado',
  );
  conferir(
    JSON.stringify(registro?.detalhes) === '{"campos":["observacoes"]}',
    'a trilha guarda o nome do campo, nunca o valor',
  );
  conferir(
    !JSON.stringify(registro).includes(EXECUCAO),
    'nenhum pedaco do texto digitado aparece na trilha',
  );

  // So a leitura BEM-SUCEDIDA fica de fora da trilha. A que falha entra de
  // proposito, pelo AuditoriaExceptionFilter: acesso negado (403) e tentativa de
  // ler o que nao existe (404) sao justamente o que uma trilha existe para
  // mostrar. Sem o recorte por status, esta conferencia falharia por causa de
  // qualquer 404 anterior — inclusive o do painel deixado aberto numa conversa
  // ja apagada, que foi como o caso apareceu.
  const leitura = await prisma.logAuditoria.count({
    where: {
      clinicaId: clinica.id,
      acao: { startsWith: 'GET /api/conversas' },
      statusHttp: 200,
    },
  });
  conferir(leitura === 0, 'leitura comum de atendente nao polui a trilha');

  // --- 2FA -----------------------------------------------------------------
  console.log('\nverificacao em duas etapas:');
  const segredo = gerarSegredoTotp();
  const gestor = await prisma.usuario.create({
    data: {
      clinicaId: clinica.id,
      nome: `Supervisor 2FA ${EXECUCAO}`,
      email: `supervisor-2fa-${EXECUCAO}@clinica.local`,
      senhaHash: await gerarHashSenha('supervisor12345'),
      papel: PapelUsuario.SUPERVISOR,
      totpSegredo: fechar(segredo),
      totpAtivadoEm: new Date(),
    },
  });

  const comDesafio = await login(gestor.email, 'supervisor12345');
  conferir(
    comDesafio.corpo.accessToken === undefined &&
      typeof comDesafio.corpo.desafio === 'string',
    'senha correta com 2FA ativo devolve desafio, nao sessao',
  );

  const codigoErrado = await fetch(`${BASE_URL}/api/auth/login/2fa`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ desafio: comDesafio.corpo.desafio, codigo: '000000' }),
  });
  conferir(codigoErrado.status === 401, 'codigo errado nao abre sessao');

  const concluido = await fetch(`${BASE_URL}/api/auth/login/2fa`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      desafio: comDesafio.corpo.desafio,
      codigo: codigoTotp(segredo),
    }),
  });
  const sessaoDoGestor = (await concluido.json()) as { accessToken?: string };
  conferir(
    concluido.status === 200 && Boolean(sessaoDoGestor.accessToken),
    'codigo do aplicativo abre a sessao',
  );
  conferir(
    (await prisma.usuario.findUniqueOrThrow({ where: { id: gestor.id } }))
      .totpSegredo?.startsWith('enc:v1:') === true,
    'o segredo TOTP esta cifrado no banco',
  );

  // --- retencao ------------------------------------------------------------
  console.log('\npolitica de retencao:');
  const antigo = new Date(Date.now() - dias(365 * 3));

  const leadAntigo = await prisma.cliente.create({
    data: {
      clinicaId: clinica.id,
      telefone: `5521${DIGITOS}`,
      nome: fechar('Lead Antigo'),
      criadoEm: antigo,
    },
  });
  await prisma.conversa.create({
    data: {
      clinicaId: clinica.id,
      clienteId: leadAntigo.id,
      status: StatusConversa.ENCERRADA,
      ultimaMensagemEm: antigo,
      criadoEm: antigo,
    },
  });
  await prisma.mensagem.create({
    data: {
      clinicaId: clinica.id,
      conversaId: (
        await prisma.conversa.findFirstOrThrow({
          where: { clienteId: leadAntigo.id },
        })
      ).id,
      remetente: 'CLIENTE',
      texto: fechar('Quanto custa um implante?'),
      enviadaEm: antigo,
    },
  });

  // Paciente antigo, mas que compareceu: prazo maior, nao pode ser tocado.
  const pacienteAntigo = await prisma.cliente.create({
    data: {
      clinicaId: clinica.id,
      telefone: `5531${DIGITOS}`,
      nome: fechar('Paciente Antigo'),
      criadoEm: antigo,
    },
  });
  await prisma.agendamento.create({
    data: {
      clinicaId: clinica.id,
      clienteId: pacienteAntigo.id,
      inicioEm: antigo,
      status: StatusAgendamento.ATENDIDO,
    },
  });

  const varredura = await fetch(`${BASE_URL}/api/lgpd/executar`, {
    method: 'POST',
    headers: comToken(sessao.token),
  });
  conferir(varredura.status === 200, 'a varredura responde 200 para o admin');

  const depoisDoLead = await prisma.cliente.findUniqueOrThrow({
    where: { id: leadAntigo.id },
  });
  conferir(
    depoisDoLead.anonimizadoEm !== null && depoisDoLead.nome === null,
    'lead sem comparecimento e fora do prazo foi anonimizado',
  );
  conferir(
    depoisDoLead.telefone.startsWith('5521') &&
      depoisDoLead.telefone !== leadAntigo.telefone,
    'o telefone virou pseudonimo mantendo so o DDD',
  );
  conferir(
    depoisDoLead.cidade === 'Rio de Janeiro',
    'a cidade estimada pelo DDD foi congelada antes de o numero sumir',
  );
  conferir(
    (
      await prisma.mensagem.findFirstOrThrow({
        where: { conversa: { clienteId: leadAntigo.id } },
      })
    ).texto === null,
    'o texto das mensagens do lead foi apagado',
  );

  const depoisDoPaciente = await prisma.cliente.findUniqueOrThrow({
    where: { id: pacienteAntigo.id },
  });
  conferir(
    depoisDoPaciente.anonimizadoEm === null,
    'paciente que ja compareceu tem prazo maior e foi poupado',
  );

  const recente = await prisma.cliente.findUniqueOrThrow({
    where: { id: cliente.id },
  });
  conferir(
    recente.anonimizadoEm === null,
    'cadastro recente nao e tocado pela varredura',
  );

  // --- copia dos dados a pedido do titular (Lote 11) ----------------------
  console.log('\ncopia dos dados a pedido do titular:');
  const pastaDeMidia = process.env.MIDIA_DIR ?? '/var/lib/whatsapp-agent/midia';
  const foto = `${clinica.id}/verifica-lgpd-${EXECUCAO}.jpg`;
  const bytesDaFoto = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x4c, 0x31, 0x31, 0xff, 0xd9]);
  const enviadaEm = new Date();
  mkdirSync(join(pastaDeMidia, clinica.id), { recursive: true });
  writeFileSync(join(pastaDeMidia, foto), bytesDaFoto);
  await prisma.mensagem.createMany({
    data: [
      {
        clinicaId: clinica.id,
        conversaId: conversa.id,
        remetente: RemetenteMensagem.CLIENTE,
        texto: fechar(`Quero meus dados ${EXECUCAO}`),
        enviadaEm: new Date(enviadaEm.getTime() - 60_000),
      },
      {
        clinicaId: clinica.id,
        conversaId: conversa.id,
        remetente: RemetenteMensagem.CLIENTE,
        tipo: TipoMensagem.IMAGEM,
        arquivoUrl: foto,
        arquivoNome: 'foto.jpg',
        arquivoMime: 'image/jpeg',
        enviadaEm,
      },
    ],
  });
  const importacao = await prisma.importacao.create({
    data: {
      clinicaId: clinica.id,
      origem: 'Planilha de teste',
      resumo: {},
      concluidaEm: new Date(),
    },
  });
  await prisma.cliente.update({
    where: { id: cliente.id },
    data: { importacaoId: importacao.id },
  });
  await prisma.mensagemImportada.create({
    data: {
      clinicaId: clinica.id,
      clienteId: cliente.id,
      importacaoId: importacao.id,
      doCliente: true,
      texto: fechar(`Mensagem antiga ${EXECUCAO}`),
      autor: fechar(`Funcionario Antigo ${EXECUCAO}`),
      enviadaEm: new Date('2026-01-10T12:00:00Z'),
    },
  });

  // Mesma pessoa, mesmo nome, em outra empresa: nao pode aparecer nem sair.
  const outraEmpresa = await prisma.clinica.create({
    data: {
      nome: `Outra LGPD ${EXECUCAO}`,
      slug: `verifica-lgpd-${EXECUCAO}`,
      ativa: false,
    },
  });
  const deOutraEmpresa = await prisma.cliente.create({
    data: {
      clinicaId: outraEmpresa.id,
      telefone: `5511${DIGITOS}`,
      nome: fechar(`Paciente LGPD ${EXECUCAO}`),
    },
  });

  type Busca = { clientes: Array<{ id: string; nome: string | null }> };
  const buscar = async (termo: string): Promise<Busca> =>
    (await (
      await fetch(`${BASE_URL}/api/lgpd/clientes?busca=${encodeURIComponent(termo)}`, {
        headers: comToken(sessao.token),
      })
    ).json()) as Busca;

  const porTelefone = await buscar(`(11) ${DIGITOS.slice(0, 5)}-${DIGITOS.slice(5)}`);
  conferir(
    porTelefone.clientes.length === 1 &&
      porTelefone.clientes[0].id === cliente.id &&
      porTelefone.clientes[0].nome === `Paciente LGPD ${EXECUCAO}`,
    'a busca pelo telefone com mascara acha so o cadastro desta empresa, com o nome decifrado',
  );
  const porNome = await buscar(`paciente lgpd ${EXECUCAO}`);
  conferir(
    porNome.clientes.map((item) => item.id).join() === cliente.id,
    'a busca pelo nome decifra e nao enxerga o homonimo da outra empresa',
  );

  const exportar = (id: string, corpo: object) =>
    fetch(`${BASE_URL}/api/lgpd/clientes/${id}/exportacao`, {
      method: 'POST',
      headers: comToken(sessao.token),
      body: JSON.stringify(corpo),
    });

  conferir(
    (await exportar(cliente.id, {})).status === 400,
    'copia sem motivo escrito e recusada',
  );
  conferir(
    (await exportar(deOutraEmpresa.id, { motivo: `Pedido do titular ${EXECUCAO}` })).status ===
      404,
    'cliente de outra empresa e 404',
  );

  const copia = await exportar(cliente.id, { motivo: `Pedido do titular ${EXECUCAO}` });
  conferir(
    copia.status === 200 && copia.headers.get('content-type') === 'application/zip',
    'a copia sai em .zip',
  );
  const noZip = lerZip(Buffer.from(await copia.arrayBuffer()));
  const nomeDaFoto = `arquivos/${enviadaEm.toISOString().slice(0, 10)}-foto.jpg`;
  conferir(
    Object.keys(noZip).join() === ['declaracao.html', 'dados.json', nomeDaFoto].join(),
    'o .zip traz a declaracao, o dados.json e a foto',
  );
  const dados = JSON.parse(noZip['dados.json']?.toString('utf8') ?? '{}') as {
    cadastro?: { nome: string };
    conversas?: Array<{ mensagens: Array<{ texto: string | null }> }>;
    historicoAnterior?: Array<{ texto: string }>;
  };
  const textoDosDados = JSON.stringify(dados);
  conferir(
    dados.cadastro?.nome === `Paciente LGPD ${EXECUCAO}` &&
      dados.conversas?.[0]?.mensagens.some(
        (mensagem) => mensagem.texto === `Quero meus dados ${EXECUCAO}`,
      ) === true,
    'nome e mensagens saem decifrados',
  );
  conferir(
    dados.historicoAnterior?.[0]?.texto === `Mensagem antiga ${EXECUCAO}` &&
      !textoDosDados.includes('Funcionario Antigo'),
    'o historico da outra plataforma sai decifrado, sem o nome do funcionario de la',
  );
  conferir(
    !textoDosDados.includes('enc:') && !textoDosDados.includes(foto),
    'nada cifrado nem caminho do servidor no dados.json',
  );
  conferir(
    noZip[nomeDaFoto]?.equals(bytesDaFoto) === true,
    'a foto vai byte a byte',
  );
  conferir(
    noZip['declaracao.html']?.toString('utf8').includes(`Paciente LGPD ${EXECUCAO}`) ===
      true,
    'a declaracao legivel traz os dados da pessoa',
  );
  const entrega = await prisma.logAuditoria.findFirst({
    where: {
      clinicaId: clinica.id,
      acao: 'LGPD copia dos dados a pedido do titular',
      recursoId: cliente.id,
    },
  });
  conferir(
    JSON.stringify(entrega?.detalhes) ===
      JSON.stringify({ motivo: `Pedido do titular ${EXECUCAO}`, arquivos: 1 }),
    'a entrega fica na trilha com o motivo e quantos arquivos foram',
  );

  // --- direito ao esquecimento --------------------------------------------
  console.log('\ndireito ao esquecimento:');
  const semMotivo = await fetch(`${BASE_URL}/api/lgpd/clientes/${cliente.id}`, {
    method: 'DELETE',
    headers: comToken(sessao.token),
    body: JSON.stringify({}),
  });
  conferir(semMotivo.status === 400, 'exclusao sem motivo escrito e recusada');

  const esquecer = await fetch(`${BASE_URL}/api/lgpd/clientes/${cliente.id}`, {
    method: 'DELETE',
    headers: comToken(sessao.token),
    body: JSON.stringify({ motivo: `Pedido do titular ${EXECUCAO}` }),
  });
  conferir(esquecer.status === 200, 'exclusao a pedido responde 200');
  conferir(
    (await prisma.cliente.findUniqueOrThrow({ where: { id: cliente.id } }))
      .anonimizadoEm !== null,
    'o cadastro foi anonimizado a pedido',
  );
  conferir(
    (await exportar(cliente.id, { motivo: `Pedido do titular ${EXECUCAO}` })).status ===
      409,
    'depois da exclusao nao ha mais copia a entregar (409)',
  );
  conferir(
    !existsSync(join(pastaDeMidia, foto)),
    'a foto saiu do disco junto com a anonimizacao',
  );

  // --- acesso de manutencao ------------------------------------------------
  console.log('\nacesso de manutencao:');
  const longoDemais = await fetch(`${BASE_URL}/api/lgpd/manutencao`, {
    method: 'POST',
    headers: comToken(sessao.token),
    body: JSON.stringify({ motivo: 'suporte sem fim', horas: 999 }),
  });
  conferir(longoDemais.status === 400, 'concessao acima do teto e recusada');

  const concedido = await fetch(`${BASE_URL}/api/lgpd/manutencao`, {
    method: 'POST',
    headers: comToken(sessao.token),
    body: JSON.stringify({
      motivo: `Investigar falha ${EXECUCAO}`,
      horas: 1,
    }),
  });
  const concessao = (await concedido.json()) as {
    id: string;
    email: string;
    senha: string;
  };
  conferir(concedido.status === 201, 'concessao criada');

  const sessaoManutencao = await login(concessao.email, concessao.senha);
  conferir(
    sessaoManutencao.status === 200,
    'a credencial temporaria entra no sistema',
  );

  const antesDaLeitura = await prisma.logAuditoria.count({
    where: { clinicaId: clinica.id, manutencao: true },
  });
  await fetch(`${BASE_URL}/api/conversas`, {
    headers: comToken(sessaoManutencao.token),
  });
  conferir(
    await aguardar(
      async () =>
        (await prisma.logAuditoria.count({
          where: { clinicaId: clinica.id, manutencao: true },
        })) > antesDaLeitura,
    ),
    'ate a leitura da sessao de manutencao entra na trilha',
  );

  // Vencida na marra: e o que a varredura periodica faria uma hora depois.
  await prisma.acessoManutencao.update({
    where: { id: concessao.id },
    data: { expiraEm: new Date(Date.now() - 1000) },
  });
  const depoisDeVencer = await login(concessao.email, concessao.senha);
  conferir(
    depoisDeVencer.status === 401,
    'concessao vencida nao loga mais, mesmo antes da varredura',
  );

  await fetch(`${BASE_URL}/api/lgpd/manutencao/${concessao.id}`, {
    method: 'DELETE',
    headers: comToken(sessao.token),
  });
  conferir(
    (
      await prisma.usuario.findUniqueOrThrow({
        where: { email: concessao.email },
      })
    ).ativo === false,
    'encerrar a concessao desativa o usuario descartavel',
  );

  // --- permissoes ----------------------------------------------------------
  console.log('\npermissoes:');
  const atendente = await prisma.usuario.create({
    data: {
      clinicaId: clinica.id,
      nome: `Atendente LGPD ${EXECUCAO}`,
      email: `atendente-lgpd-${EXECUCAO}@clinica.local`,
      senhaHash: await gerarHashSenha('atendente12345'),
      papel: PapelUsuario.ATENDENTE,
    },
  });
  const sessaoAtendente = await login(atendente.email, 'atendente12345');

  for (const [rota, rotulo] of [
    ['/api/lgpd', 'painel de LGPD'],
    ['/api/auditoria', 'trilha de auditoria'],
    ['/api/lgpd/clientes?busca=paciente', 'busca de titular'],
  ] as const) {
    const resposta = await fetch(`${BASE_URL}${rota}`, {
      headers: comToken(sessaoAtendente.token),
    });
    conferir(resposta.status === 403, `atendente recebe 403 no ${rotulo}`);
  }

  // O 403 vem do RolesGuard, que roda antes de qualquer interceptor: e o
  // AuditoriaExceptionFilter que garante o registro do acesso negado.
  conferir(
    await aguardar(async () =>
      (
        await prisma.logAuditoria.findMany({
          where: { usuarioId: atendente.id, statusHttp: 403 },
        })
      ).length >= 2,
    ),
    'o acesso negado pelo guard tambem entra na trilha',
  );

  await limpar([cliente.id, leadAntigo.id, pacienteAntigo.id, deOutraEmpresa.id], [
    gestor.id,
    atendente.id,
  ], concessao.email);
  await prisma.importacao.delete({ where: { id: importacao.id } });
  await prisma.clinica.delete({ where: { id: outraEmpresa.id } });
  rmSync(join(pastaDeMidia, foto), { force: true });
}

async function limpar(
  clientes: string[],
  usuarios: string[],
  emailDeManutencao: string,
): Promise<void> {
  console.log('\nlimpeza:');
  await prisma.logAuditoria.deleteMany({
    where: { usuario: { email: emailDeManutencao } },
  });
  await prisma.cliente.deleteMany({ where: { id: { in: clientes } } });
  await prisma.usuario.deleteMany({ where: { id: { in: usuarios } } });
  await prisma.usuario.deleteMany({ where: { email: emailDeManutencao } });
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

    console.log('\nEndurecimento de LGPD verificado.');
  });
