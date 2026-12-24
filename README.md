# Agente de Gerenciamento de WhatsApp — Clínica Odontológica

Backend NestJS + painel React para atendimento de leads de WhatsApp, seguindo o
plano de etapas ETP1–ETP16 documentado no Notion.

> **Status:** todas as fases do plano estão concluídas — 1 (infra), 2 (auth e
> papéis), 3 (schema — ETP4), 4 (webhook — ETP2/ETP5), 5 (identificação do lead
> — ETP5/ETP10), 6 (triagem — ETP11), 7 (fila — ETP8/ETP9), 8 (painel — ETP6),
> 9 (kanban — ETP7), 10 (agenda — ETP1), 11 (automações — ETP14),
> 12 (notificações — ETP13), 13 (dashboard — ETP12), 14 (LGPD — ETP15),
> 14.5 (buracos operacionais) e 15 (deploy — ETP16). O repositório está no
> GitHub com CI verde.
>
> **O que falta é externo ao código:** a verificação do negócio na Meta (ETP2),
> sem a qual a integração nunca foi exercida de verdade — todo envio e download
> roda simulado, com `META_ACCESS_TOKEN` vazio — e a decisão sobre a cobrança da
> Meta que entra em vigor em 01/10/2026. A única lacuna de código conhecida é o
> **envio** de mídia pelo atendente, que depende de número real.

## Stack (ETP3)

| Camada        | Escolha                                    |
| ------------- | ------------------------------------------ |
| Backend       | NestJS 11 (Node 20)                        |
| Frontend      | React 18 + Vite                            |
| Banco         | PostgreSQL 16 via Prisma                   |
| Cache / filas | Redis 7 + BullMQ                           |
| Tempo real    | Socket.io                                  |
| Dev/Deploy    | Docker Compose (Nginx entra na Fase 15)    |

## Como rodar

Pré-requisitos: Docker + Docker Compose v2.

```bash
cp .env.example .env      # já vem com defaults de desenvolvimento
docker compose up --build
docker compose exec api npm run seed -w @whatsapp-agent/api   # cria empresa + admin
```

O seed cria a empresa inicial ("Empresa Modelo", ou o nome de
`SEED_CLINICA_NOME`), o usuário administrador
(`admin@clinica.local` / `admin12345` por padrão — troque em `.env`) e os dados
de base do domínio: a campanha "Orgânico" (default da ETP10), as cinco tags da
ETP4 e os quatro templates que as automações da ETP14 precisam. É idempotente:
rodar de novo não duplica nada, não sobrescreve senha e não desfaz ajustes
feitos nos templates. Sem `SEED_CLINICA_NOME`, ele reaproveita a primeira
empresa que já existir, em vez de criar outra. Enquanto não houver nenhum
operador da plataforma, o admin do seed recebe essa marca (ver
[Várias empresas na mesma instalação](#várias-empresas-na-mesma-instalação-lote-8)).

- Painel: <http://localhost:5173>
- API: <http://localhost:3000/api>
- Health: <http://localhost:3000/api/health>

O painel pede login e abre no atendimento: lista de conversas e fila à esquerda,
histórico no centro, dados do paciente à direita, tudo atualizando em tempo real.
A aba "Diagnóstico" mantém o estado de Postgres, Redis e das filas, a equipe da
clínica (ADMIN/SUPERVISOR) e o botão que exercita o caminho completo
`HTTP → BullMQ (Redis) → worker → Socket.io → navegador`.

Comandos úteis:

```bash
docker compose logs -f api web    # logs
docker compose down               # parar
docker compose down -v            # parar e apagar os volumes (banco zerado)
docker compose exec api npm test                          # testes (API + painel)
docker compose exec api npm run test:web                  # só o painel (vitest)
docker compose exec api node scripts/smoke.mjs            # smoke ponta a ponta
docker compose exec api npm run verifica:tenant -w @whatsapp-agent/api  # isolamento por clínica
docker compose exec api npm run simula:webhook -w @whatsapp-agent/api  # webhook + identificação ponta a ponta
docker compose exec api npm run reprocessa:pendentes -w @whatsapp-agent/api  # retoma eventos pendentes
docker compose exec api npm run verifica:fila -w @whatsapp-agent/api   # fila multiatendente ponta a ponta
docker compose exec api npm run verifica:painel -w @whatsapp-agent/api # painel, kanban e agenda ponta a ponta
docker compose exec api npm run verifica:automacoes -w @whatsapp-agent/api  # as 4 regras da ETP14
docker compose exec api npm run operador -w @whatsapp-agent/api -- pessoa@empresa.com  # marca operador da plataforma
docker compose exec api sh -c "cd apps/api && npx prisma migrate dev"  # nova migration
```

### Portas

O Postgres do compose sobe em **5433** no host (5432 costuma já estar ocupado
por uma instalação local). Dentro da rede do Docker os serviços se falam pelos
nomes `postgres:5432` e `redis:6379`.

### Rodando fora do Docker

Requer Node 20+ (a máquina de desenvolvimento hoje tem a v18, então o caminho
recomendado é o Docker). Com Node 20:

```bash
npm install
docker compose up -d postgres redis
npm run start:dev -w @whatsapp-agent/api
npm run dev -w @whatsapp-agent/web
```

## Estrutura

```
apps/api                   backend NestJS
  prisma/schema.prisma     schema completo do domínio (ETP4)
  prisma/seed.ts           empresa inicial, admin, campanha orgânica, tags e templates
  scripts/verifica-tenant.ts  prova o isolamento por clínica contra o Postgres
  scripts/simula-webhook.ts   simula o webhook da Meta (assinado) ponta a ponta
  scripts/reprocessa-pendentes.ts  retoma eventos cuja identificação falhou
  scripts/verifica-fila.ts    exercita a fila (claim, transferência, timeout)
  scripts/verifica-painel.ts  exercita painel, kanban e agenda
  scripts/verifica-automacoes.ts  monta os 4 gatilhos da ETP14 e roda a varredura
  src/config               validação de env (zod) e configuração tipada
  src/auth                 login, refresh, guards de JWT e papéis
  src/usuarios             CRUD de usuários da clínica (restrito por papel)
  src/prisma               PrismaService, healthcheck do banco e escopo por clínica
  src/redis                cliente ioredis compartilhado
  src/queue                BullMQ: filas `system` e `whatsapp`, worker de sistema
  src/whatsapp             Meta Cloud API: webhook (assinatura, parser, fila) e envio
  src/atendimento          identificação do lead, atribuição de origem e triagem do bot
  src/fila                 fila multiatendente: claim, timeout, distribuição
  src/conversas            dados do painel: lista, histórico, resposta ao paciente
  src/kanban               quadro do funil e movimentação de cartão (ETP7)
  src/agenda               agendamentos, comparecimento e cadastro de dentistas
  src/automacoes           as 4 regras da ETP14 e a varredura periódica
  src/plataforma           área do operador: empresas, WhatsApp de cada uma (Lote 8),
                           uso e custo por empresa (Lote 9)
  src/realtime             gateway Socket.io (handshake autenticado)
  src/health               readiness/liveness
  src/system               endpoints de diagnóstico
apps/web                   painel React + Vite
  src/components/painel    painel de 3 colunas (ETP6) + presença do atendente
  src/components/kanban    quadro do funil (ETP7)
  src/components/agenda    agenda do dia e marcação a partir da conversa (ETP1)
  src/components/plataforma  empresas da instalação e o WhatsApp de cada uma (Lote 8),
                             uso e custo por empresa (Lote 9)
  src/teste/setup.ts       preparo do vitest (jsdom + testing-library)
  src/lib/api.ts           fetch autenticado com refresh automático
  src/contexts             sessão do usuário e conexão Socket.io compartilhada
docker-compose.yml         postgres, redis, api, web
Dockerfile.dev             imagem única de desenvolvimento (node:20-alpine)
```

## Endpoints

| Método | Rota                     | Acesso            | Descrição                                        |
| ------ | ------------------------ | ----------------- | ------------------------------------------------ |
| GET    | `/api/health/live`       | público           | Liveness                                         |
| GET    | `/api/health`            | público           | Readiness: Postgres, Redis e fila (200 / 503)    |
| POST   | `/api/auth/login`        | público           | Access token no corpo, refresh em cookie httpOnly |
| POST   | `/api/auth/login/2fa`    | público           | Conclui o login de quem tem 2FA ativo            |
| POST   | `/api/auth/refresh`      | público           | Rotaciona o refresh token (lido do cookie)       |
| POST   | `/api/auth/logout`       | público           | Revoga o refresh token e apaga o cookie          |
| GET    | `/api/auth/me`           | autenticado       | Perfil do usuário logado                         |
| POST   | `/api/auth/senha`        | autenticado       | Troca a própria senha: derruba as sessões e devolve uma nova |
| GET    | `/api/auth/2fa`          | autenticado       | Situação do segundo fator                        |
| POST   | `/api/auth/2fa/iniciar`  | autenticado       | Gera o segredo e o QR code                       |
| POST   | `/api/auth/2fa/ativar`   | autenticado       | Confirma o código e devolve os códigos de recuperação |
| POST   | `/api/auth/2fa/desativar`| autenticado       | Desliga o 2FA (exige a senha)                    |
| POST   | `/api/auth/2fa/codigos`  | autenticado       | Gera novos códigos de recuperação                |
| GET    | `/api/usuarios`          | ADMIN, SUPERVISOR | Usuários da clínica                              |
| POST   | `/api/usuarios`          | ADMIN             | Cria usuário (devolve uma senha temporária)      |
| PATCH  | `/api/usuarios/:id`      | ADMIN             | Altera nome, e-mail, papel, unidades ou situação |
| POST   | `/api/usuarios/:id/senha` | ADMIN            | Reseta a senha (devolve uma temporária)          |
| GET    | `/api/clinica`           | ADMIN, SUPERVISOR | Horário de atendimento, fuso e ids da Meta (só leitura) |
| PATCH  | `/api/clinica`           | ADMIN, SUPERVISOR | Altera a configuração (recursos: só ADMIN)       |
| GET    | `/api/plataforma/empresas` | operador        | Empresas da instalação (Lote 8)                  |
| POST   | `/api/plataforma/empresas` | operador        | Cria a empresa e o primeiro admin (senha provisória) |
| PATCH  | `/api/plataforma/empresas/:id/situacao` | operador | Ativa ou desativa a empresa               |
| PUT    | `/api/plataforma/empresas/:id/whatsapp` | operador | Liga número, WABA e token da empresa      |
| POST   | `/api/plataforma/empresas/:id/whatsapp/conferir` | operador | Confere na Meta com as credenciais dela |
| PUT    | `/api/plataforma/empresas/:id/teto` | operador | Teto do custo da Meta só da empresa (Lote 9) |
| GET    | `/api/plataforma/uso?mes=AAAA-MM` | operador | Uso e custo de cada empresa no mês (Lote 9) |
| GET    | `/api/plataforma/uso/planilha?mes=AAAA-MM` | operador | O mesmo uso em CSV para o Excel (Lote 9) |
| POST   | `/api/system/queue-ping` | ADMIN             | Enfileira um job de teste                        |
| GET    | `/api/fila`              | atendimento       | Conversas aguardando, mais antiga primeiro       |
| GET    | `/api/fila/minhas`       | atendimento       | Minhas conversas + minutos até a auto-liberação  |
| PUT    | `/api/fila/presenca`     | atendimento       | Marca o atendente online/offline (ETP9)          |
| POST   | `/api/fila/:id/assumir`  | atendimento       | Assume a conversa (409 se já é de outro)         |
| POST   | `/api/fila/:id/liberar`  | atendimento       | Devolve para a fila                              |
| POST   | `/api/fila/:id/transferir` | ADMIN, SUPERVISOR | Reatribuição manual                           |
| POST   | `/api/fila/manutencao`   | ADMIN             | Roda a varredura de auto-liberação na hora       |
| GET    | `/api/conversas`         | atendimento       | Lista da coluna esquerda (filtros e busca)       |
| GET    | `/api/conversas/:id`     | atendimento       | Dados do paciente (coluna direita)               |
| GET    | `/api/conversas/:id/mensagens` | atendimento | Histórico paginado (coluna central)              |
| POST   | `/api/conversas/:id/mensagens` | atendimento | Responde o paciente (só quem assumiu)            |
| POST   | `/api/conversas/:id/lida` | atendimento      | Zera o contador de não lidas                     |
| POST   | `/api/conversas/:id/template` | atendimento  | Responde com template (única saída fora das 24 h)|
| PATCH  | `/api/conversas/:id/cliente` | atendimento   | Nome e observações do paciente                   |
| GET    | `/api/kanban`            | atendimento       | Quadro do funil, 7 colunas com totais            |
| PATCH  | `/api/kanban/:clienteId` | atendimento       | Move o cartão de coluna                          |
| GET    | `/api/agendamentos`      | atendimento + dentista | Agenda por período, dentista ou paciente    |
| POST   | `/api/agendamentos`      | atendimento       | Marca a consulta                                 |
| PATCH  | `/api/agendamentos/:id`  | atendimento       | Remarca ou ajusta a consulta                     |
| POST   | `/api/agendamentos/:id/status` | atendimento | Compareceu / faltou / confirmou / cancelou       |
| GET    | `/api/dentistas`         | atendimento + dentista | Dentistas da clínica                        |
| POST   | `/api/dentistas`         | ADMIN, SUPERVISOR | Cadastra dentista                                |
| PATCH  | `/api/dentistas/:id`     | ADMIN, SUPERVISOR | Edita ou desativa dentista                       |
| GET    | `/api/automacoes`        | atendimento       | Regras ativas e o que cada uma dispara           |
| POST   | `/api/automacoes/executar` | ADMIN           | Roda a varredura das automações na hora          |
| GET    | `/api/templates`         | atendimento       | Templates da Meta, com nº de campos e situação   |
| POST   | `/api/templates`         | ADMIN, SUPERVISOR | Cria template                                    |
| PATCH  | `/api/templates/:id`     | ADMIN, SUPERVISOR | Edita texto/nome na Meta e registra a aprovação  |
| DELETE | `/api/templates/:id`     | ADMIN             | Remove (bloqueado para os usados por automação)  |
| GET    | `/api/auditoria`         | ADMIN             | Trilha de auditoria, com filtros (ETP15)         |
| GET    | `/api/lgpd`              | ADMIN             | Prazos de retenção e números da base             |
| POST   | `/api/lgpd/executar`     | ADMIN             | Roda a varredura de retenção na hora             |
| DELETE | `/api/lgpd/clientes/:id` | ADMIN             | Direito ao esquecimento (exige motivo)           |
| GET    | `/api/lgpd/manutencao`   | ADMIN             | Acessos de suporte concedidos                    |
| POST   | `/api/lgpd/manutencao`   | ADMIN             | Concede acesso temporário e auditado             |
| DELETE | `/api/lgpd/manutencao/:id` | ADMIN           | Encerra o acesso antes do prazo                  |
| GET    | `/api/webhooks/whatsapp` | público (Meta)    | Handshake: devolve `hub.challenge`               |
| POST   | `/api/webhooks/whatsapp` | público (Meta)    | Recebe eventos; exige assinatura HMAC válida     |

Toda rota é fechada por padrão: o `JwtAuthGuard` é global e só libera o que
estiver marcado com `@Public()`.

As duas rotas do webhook são públicas para o `JwtAuthGuard` (quem chama é a
Meta, que não tem token nosso) e protegidas pelos mecanismos da própria Meta: o
GET exige o verify token, o POST exige assinatura HMAC-SHA256 válida.

Eventos de socket: `system:hello` (na conexão autenticada), `system:pong`
(resposta a `system:ping`), `system:queue-processed` (emitido pelo worker),
`system:unauthorized` (handshake sem token válido, seguido de desconexão),
`whatsapp:mensagem-recebida` e `whatsapp:status-mensagem` (ingestão crua) e
`atendimento:mensagem` (já com cliente, conversa e origem resolvidos) e
`atendimento:mensagem-enviada` (o que sai daqui), `fila:conversa-assumida`,
`fila:conversa-liberada`, `fila:conversa-transferida`, `fila:presenca`,
`conversa:lida`, `kanban:cartao-movido`, `agenda:atualizada` e
`automacao:alerta` — todos emitidos apenas na sala da clínica dona do número.

"atendimento" na tabela acima = ADMIN, SUPERVISOR ou ATENDENTE. Dentista fica de
fora da fila: aparece nos agendamentos e nas métricas, mas não atende no
WhatsApp.

## Variáveis de ambiente

Descritas em `.env.example`. `JWT_SECRET` é obrigatória e exige no mínimo 32
caracteres — em produção, gere com `openssl rand -hex 32`.

`META_APP_SECRET`, `META_VERIFY_TOKEN`, `META_ACCESS_TOKEN` e
`META_PHONE_NUMBER_ID` são **obrigatórias quando `NODE_ENV=production`**: a API
se recusa a subir sem elas, em vez de descobrir a ausência no primeiro webhook.
Em desenvolvimento, `.env.example` traz valores locais que fazem o simulador
funcionar de imediato.

Com várias empresas (Lote 8), `META_ACCESS_TOKEN` é o token **da plataforma**:
vale para toda empresa que não tiver token próprio. `META_PHONE_NUMBER_ID` e
`META_WABA_ID` só servem para o seed ligar a primeira empresa e para o
`meta:conferir`. O envio nunca usa o número do ambiente: cada empresa envia
pelo dela.

`CRIPTO_CHAVE` é a chave AES-256 dos campos sensíveis em repouso (ETP15).
Também é obrigatória em produção, e a chave de desenvolvimento do
`.env.example` é **recusada explicitamente** quando `NODE_ENV=production` — uma
chave publicada no repositório não protege nada. Gere a sua com `openssl rand
-base64 32` e guarde-a fora do banco: **trocá-la depois de haver dado gravado
torna esse dado ilegível**, porque não há como decifrar com outra chave.

## Modelo de dados (ETP4)

| Tabela               | Papel no fluxo                                                        |
| -------------------- | --------------------------------------------------------------------- |
| `clinicas`           | Tenant. Toda tabela de domínio aponta para cá por `clinica_id`.        |
| `usuarios`           | Os "atendentes" da ETP4, com papel e flag `online` (ETP9).            |
| `dentistas`          | Quem atende; `usuario_id` opcional para o dentista que usa o painel.  |
| `clientes`           | Lead/paciente. Único por `(clinica_id, telefone)` — a busca da ETP5.  |
| `tags` / `cliente_tags` | Etiquetas por clínica, aplicadas aos clientes.                     |
| `conversas`          | Thread de atendimento: fila, atendente, campanha e janela de 24h.     |
| `mensagens`          | Cada evento da conversa; `wa_message_id` único garante idempotência.  |
| `agendamentos`       | Consulta com dentista, status e marcos das automações da ETP14.       |
| `campanhas`          | Origem do tráfego pago (ETP10) e base do ROI da ETP12.               |
| `templates_mensagem` | Templates aprovados na Meta, obrigatórios fora da janela de 24h.      |
| `webhook_eventos`    | Evento cru do webhook: dedup, auditoria e reprocessamento (Fase 4).   |

Três desvios conscientes do texto da ETP4, anotados também no topo do
`schema.prisma`:

1. **"Atendentes" = `usuarios`.** A tabela já existia desde a Fase 2 com os
   mesmos campos e mais papéis; ganhou só a coluna `online` que a ETP9 exige.
2. **"Conversas" virou `conversas` + `mensagens`.** O texto original guardava
   `remetente`/`texto`/`arquivo` no mesmo registro da conversa, o que
   impossibilita o painel da ETP6 e a deduplicação do webhook da ETP5.
3. **`data` + `hora` do agendamento viraram um `inicio_em`** timestamp — é o que
   permite ordenar a agenda e agendar os lembretes da ETP14.

### Escopo por clínica em runtime

`prisma.paraClinica(clinicaId)` devolve um cliente Prisma em que toda operação
sobre as tabelas de domínio já sai filtrada por `clinica_id` (via
`AND: [{ clinicaId }]`, o único formato que o `upsert` aceita). Serviços de
domínio devem usar sempre esse cliente, com o `clinicaId` do token.

Divisão entre tipo e runtime: os tipos gerados pelo Prisma continuam exigindo
`clinicaId` no `create` e não há como reescrevê-los pela extension — então o
`create` passa o campo explicitamente (o compilador não deixa esquecer, e a
extension confere que é a clínica do escopo), enquanto leituras, updates e
deletes não escrevem filtro nenhum. Fora do alcance da extension, por
construção: escritas aninhadas, `$queryRaw` e `$executeRaw`.

`npm run verifica:tenant -w @whatsapp-agent/api` cria duas clínicas
temporárias, tenta atravessar a fronteira nos dois sentidos e apaga tudo no fim.

**Varreduras periódicas** (auto-liberação da fila, automações da ETP14) são a
exceção: elas precisam olhar todas as clínicas de uma vez, o que o cliente
escopado por definição não faz. Para elas existe `prisma.paraManutencao()`, que
**decifra os campos da ETP15 mas não filtra por clínica** — quem chama lê o
`clinicaId` de cada linha e usa `paraClinica()` para escrever. Nunca use o
`PrismaClient` cru aí: sem a extension de cifragem, o nome do paciente volta
como `enc:v1:...` e vai parar em parâmetro de template pago.

## Ingestão do webhook da Meta (ETP2/ETP5)

Caminho de um evento: `POST` assinado → verificação HMAC → parser →
`clinica` resolvida pelo `phone_number_id` → job no BullMQ → worker grava o
evento cru → socket da clínica.

- **Assinatura obrigatória.** O `X-Hub-Signature-256` é conferido contra o corpo
  **cru** da requisição (`rawBody: true` no bootstrap) com comparação em tempo
  constante. Não há modo de bypass: sem `META_APP_SECRET` o endpoint responde
  503 em vez de aceitar sem verificar.
- **Deduplicação em duas camadas.** Cada evento gera uma `chaveDedup`
  (`msg:<wamid>`, `status:<wamid>:<status>`), usada como `jobId` no BullMQ e como
  índice único em `webhook_eventos`. A fila absorve o reenvio imediato; a unique
  cobre o caso do job já ter saído do Redis.
- **Responde 200 sempre que a requisição é autêntica**, inclusive quando não há
  nada a fazer (número desconhecido, evento sem id). Qualquer outro status faz a
  Meta reenviar o mesmo webhook, e reenviar algo que nunca vai dar certo só
  enche a fila.
- **Status de entrega nunca regride**: um `sent` atrasado não desmarca uma
  mensagem já lida, e uma falha é terminal.
- **Multi-tenant desde já**: a clínica sai de `metadata.phone_number_id` →
  `clinicas.meta_phone_number_id` (único). Número sem clínica, ou clínica
  inativa, é registrado no log e descartado.

Mensagem recebida é gravada com `processado_em` nulo e só é concluída pela
identificação do lead (abaixo). Se essa etapa falhar, o motivo fica em
`webhook_eventos.erro`, o BullMQ refaz o job e, esgotadas as tentativas,
`npm run reprocessa:pendentes` retoma a partir do evento guardado — sem depender
do Redis.

**O que ficou de fora, e por quê:** o *download* das mídias (a ETP5 pede
armazenamento do arquivo) não entra aqui. O webhook traz apenas o `media_id`, e
baixar o binário exige `META_ACCESS_TOKEN` real e uma decisão de armazenamento
(volume local vs. S3/R2) que depende do provedor de hospedagem — ainda não
escolhido. Os metadados da mídia (id, mime, nome, sha256, legenda) já são
extraídos e guardados, então o download é um passo isolado quando houver token e
destino. Envio de mensagem também não entra: vem junto com a triagem (Fase 6).

## Identificação do lead e atribuição de origem (ETP5/ETP10)

Cada evento `MENSAGEM_RECEBIDA` vira dado de domínio em uma única transação:
cliente, conversa, mensagem, campanha e a conclusão do evento.

- **Recorrente por telefone (ETP1).** O telefone (único por `clinica_id`) é a
  chave: quem já está cadastrado com nome e tratamento pula a triagem e a
  conversa nasce em `AGUARDANDO` (fila). Lead novo nasce em `BOT`, para a triagem
  da Fase 6. Um lead que abandonou o bot antes de informar o tratamento volta
  para o bot — mandá-lo para a fila entregaria ao atendente uma conversa vazia.
- **Uma conversa por "entrada".** Mensagem nova entra na conversa aberta do
  cliente, se houver; conversa encerrada não é reaberta, a volta abre outra.
- **Origem (ETP10), nesta ordem:** `referral` do webhook → UTM no texto →
  palavra-chave do link `wa.me/...?text=FACEBOOK` → `Orgânico`. O `referral`
  ganha porque não depende do usuário, que pode editar o texto do link.
- **Campanha do anúncio é criada automaticamente** quando ainda não existe,
  amarrada pelo `meta_anuncio_id` (não pelo nome, que a clínica pode renomear).
  Sem isso, todo lead de um anúncio novo ficaria órfão e o ROI da ETP12 não
  fecharia. Origem por palavra-chave do link **não** cria campanha: ela diz o
  canal, não a campanha.
- **First touch preservado**: origem e campanha do cliente nunca são
  sobrescritas; a atribuição da entrada específica fica na conversa, com o
  `referral` cru guardado para auditoria.
- **Paciente que volta a falar sai de um estado terminal do kanban**
  (Concluído/Perdido/Faltou → Em Atendimento).
- **Idempotência** pela unique de `mensagens.wa_message_id`: como o insert da
  mensagem está na mesma transação dos contadores, uma reentrega da Meta não
  duplica mensagem nem incrementa "não lidas" duas vezes.

## Triagem do chatbot e envio de mensagens (ETP11)

O bot responde 24h; o atendimento humano tem horário. A máquina de estados vive
em `conversas.etapa_bot` (não em memória: cada mensagem chega em um job
diferente).

| Etapa | O que o bot faz |
| ----- | --------------- |
| `NAO_INICIADA` | Saúda e faz a primeira pergunta que falta |
| `AGUARDANDO_NOME` | Só quando o perfil do WhatsApp não trouxe o nome |
| `AGUARDANDO_IDADE` | Aceita "34", "tenho 34 anos"; recusa o ambíguo |
| `AGUARDANDO_TRATAMENTO` | Lista interativa de serviços; texto livre não conta |
| `CONCLUIDA` | Escalou para a fila (`AGUARDANDO`) |
| `ENCERRADA_FORA_DE_HORARIO` | Informou o retorno e encerrou |

- **Fora do horário** o bot informa quando a clínica volta ("hoje às 08:00",
  "na segunda-feira às 08:00") e encerra a conversa, sem coletar dados. O
  horário fica em `clinicas.horario_atendimento` (JSON por dia da semana, com
  janelas) e é avaliado no `clinicas.fuso_horario` — comparar com a hora do
  servidor em UTC atenderia a clínica três horas adiantado.
- **Botões e listas, não texto livre**, para escolher o serviço: a escolha vale
  pelo `id` do item, não pelo que o paciente digitou. Nome e idade não têm
  alternativa interativa e seguem em texto.
- **Nenhuma opção de urgência na lista**, porque a ETP1 decidiu que a v1 não faz
  triagem de gravidade — oferecer o botão criaria uma expectativa de prioridade
  que o sistema ainda não entrega.
- **Sempre escala para humano** ao fim da triagem; o bot não tenta responder
  endereço, preço ou convênio. Depois de 3 respostas inválidas ele desiste e
  escala de qualquer forma, em vez de repetir a pergunta para sempre.
- Conversa que um atendente já assumiu não volta para o bot.

### Envio pela Cloud API

`EnvioService` grava a mensagem **antes** de enviar e atualiza depois: se a Meta
recusar, ela fica no histórico como `FALHOU` com o motivo, em vez de o paciente
receber algo que o painel não mostra. Texto livre é barrado quando a conversa
está fora da janela de 24h (ETP2) — só template aprovado passa.

O envio sai pelo número da empresa dona da conversa e com o token dela, ou com
o `META_ACCESS_TOKEN` da plataforma se ela não tiver um (Lote 8). Empresa sem
número ligado não envia, e empresa desativada também não.

Sem token nenhum (nem o da empresa, nem o `META_ACCESS_TOKEN`), o envio é
**simulado**: o payload vai para o log e a resposta traz um id local, o que
permite exercitar a triagem inteira sem número real. Isso nunca acontece em
produção, porque o boot exige as variáveis `META_*` quando
`NODE_ENV=production`.

## Fila multiatendente (ETP8/ETP9)

A conversa entra na fila quando a triagem termina (ou quando um recorrente é
reconhecido) e só sai dela por **claim manual**.

- **Distribuição é sugestão, não reserva** (ETP9): o sistema aponta o atendente
  online com menos conversas ativas, mas qualquer atendente pode assumir — senão
  um atendente que sai no meio do expediente deixaria leads presos. Sugestões
  pendentes contam como carga, para várias conversas chegando juntas não caírem
  todas na mesma pessoa.
- **Exclusividade** depois do claim: o segundo a clicar recebe `409`.
- **Auto-liberação em 15 minutos** sem resposta do atendente (ETP8), para o lead
  não ficar preso com quem saiu para o almoço. O prazo reinicia a cada resposta
  do atendente — mensagem do bot não conta. Uma varredura roda a cada minuto
  como job repetível do BullMQ (id fixo, então subir várias instâncias da API não
  multiplica a varredura).
- **Só atendente `online` recebe sugestão**; ficar offline redistribui as
  sugestões pendentes, mas não mexe no que já foi assumido. Clicar em assumir
  marca o atendente como online — é prova de presença melhor que qualquer
  heurística.
- **Reatribuição manual** é decisão de supervisão (ADMIN/SUPERVISOR).
- Toda troca de mão vira **nota interna** no histórico da conversa
  (`remetente = SISTEMA`, `status = INTERNA`): nunca vai para a Meta e fica fora
  das métricas de envio da ETP12, mas o painel da ETP6 consegue contar a
  história.

## Painel de conversas (ETP6)

Três colunas, como o plano pede:

1. **Esquerda** — abas *Fila* (o que espera atendimento, com o botão assumir e a
   marca de "sugerida para você"), *Minhas* e *Todas*, mais busca por nome ou
   telefone e badge de não lidas.
2. **Centro** — histórico da conversa, incluindo as notas de sistema que
   explicam troca de mão e devolução por inatividade. Enter envia, Shift+Enter
   quebra linha. O campo fica bloqueado para quem não assumiu — a exclusividade
   da ETP8 vale também no envio, e não só na fila.
3. **Direita** — telefone, origem e campanha, idade, tratamento, dentista,
   status do funil e observações editáveis. Telefone e origem são leitura: um
   vem da Meta, o outro é a atribuição que sustenta o ROI da ETP12.

O cabeçalho traz o botão de presença (ETP9) — só quem está *Disponível* recebe
sugestão de conversa.

**Tema claro** (Lote 13): o botão de sol/lua no cabeçalho (e no canto da tela de
login) troca entre o escuro, que continua sendo o padrão, e o claro. A escolha
fica no navegador de cada pessoa (`localStorage`, chave `tema`), não na conta.
O CSS só troca os tokens do topo de `index.css` quando o `<html>` tem
`data-tema="claro"`; `public/tema.js` aplica a escolha antes da primeira pintura,
num arquivo à parte porque a CSP de produção bloqueia script inline, e o service
worker guarda esse arquivo para o painel instalado abrir no tema certo sem rede. O
`tema.spec.ts` confere que todo texto do claro passa de 4,5:1 de contraste.

**Tempo real**: uma única conexão Socket.io para o painel inteiro
(`RealtimeProvider`). Quando chega evento, a tela **recarrega o que está
visível** em vez de aplicar cada evento incrementalmente: numa clínica o volume é
pequeno, e recarregar elimina a classe de bug em que a tela diverge do banco
depois de uma sequência de eventos fora de ordem. Um debounce de 300 ms evita
rajada de requisições.

**Fora da janela de 24 h** o composer é bloqueado com aviso: a resposta livre só
existe dentro da janela da Meta (ETP2), e template ainda não tem interface — vem
com as automações da ETP14.

## Kanban do funil (ETP7)

Sete colunas, na ordem do plano: Novos Leads → Em Atendimento → Orçamento →
Agendado → Concluído, mais **Faltou** e **Perdido**, que a ETP7 acrescentou
porque a ETP1 pergunta "paciente compareceu?" e essa resposta precisa de lugar.
As duas aparecem destacadas: são saídas do fluxo, não etapas dele.

- As colunas **são** os valores de `clientes.status_funil` — sem estado próprio,
  não há duas fontes de verdade para o mesmo fato.
- Parte das transições já era automática: a Fase 5 tira do estado terminal quem
  volta a falar. Esta fase acrescenta a mudança manual.
- **Qualquer transição é permitida**, inclusive voltar no funil: o quadro
  registra o que a clínica já sabe, e travar caminhos só faria o atendente
  registrar errado para conseguir salvar.
- Cada mudança vira **nota no histórico** da conversa aberta ("Funil: Novos
  Leads → Orçamento (por ana@…)"), que é onde alguém vai procurar depois por que
  um lead virou perdido.
- Arrastar funciona, e cada cartão também tem um **seletor de coluna**: teclado e
  leitor de tela não arrastam, e num quadro de sete colunas o seletor costuma ser
  mais rápido que atravessar a tela.
- O cartão mostra o total real da coluna, mesmo quando os cartões vêm paginados,
  e "Abrir" leva direto para a conversa no painel de atendimento.

## Agenda e comparecimento (ETP1)

Fecha o fluxo central do plano: consulta marcada → paciente compareceu? → sim
vira Concluído, não vira Faltou (que é de onde a automação de reengajamento da
ETP14 vai partir).

- **Marcar a consulta acontece dentro da conversa**, na coluna direita do painel:
  é onde o atendente está quando combina o horário com o paciente. O
  procedimento já vem sugerido com o tratamento que a triagem registrou.
- **A aba Agenda** mostra o dia, filtra por dentista e traz os botões de desfecho
  (Compareceu, Faltou, +1 semana) e o atalho para abrir a conversa.
- **Cada desfecho reposiciona o paciente no kanban** — Compareceu → Concluído,
  Faltou → Faltou, Cancelado → Em Atendimento (e não Perdido: quem decide que o
  lead se perdeu é a clínica, no quadro). Confirmar presença não mexe no funil,
  porque não muda a etapa.
- **Remarcar devolve a consulta para Agendado** e limpa as marcas de lembrete e
  follow-up: quem já remarcou não deve continuar sendo perseguido pela ETP14.
- **Conflito de horário no mesmo dentista é recusado** com 409. Consulta sem
  dentista definido não conflita com nada — "a definir" é um estado legítimo.
- Marcação, falta e remarcação viram **nota no histórico** da conversa.
- **Dentista lê a agenda** (é a tela que interessa a ele, e abre nela ao entrar),
  mas não marca consulta nem registra comparecimento: isso é trabalho da
  recepção.

## Motor de automações (ETP14)

As quatro regras do plano, **fixas no código** (decisão de 2026-08-12: mudar uma
regra exige deploy; motor configurável fica para a versão SaaS). Uma varredura
roda a cada 2 minutos como job repetível do BullMQ.

| Gatilho | O que acontece | Custo |
| ------- | -------------- | ----- |
| Conversa esperando +10 min na fila | Avisa a equipe (evento + nota interna) | nenhum |
| Consulta nas próximas 24 h | Template `lembrete_consulta` | mensagem |
| Paciente faltou (1 h após o horário) | Template `retorno_falta` | mensagem |
| Atendimento concluído (24 h depois) | Template `pesquisa_satisfacao` | mensagem |

- **Fora da janela de 24 h só template aprovado passa** (ETP2). Se o template
  ainda estiver `PENDENTE` na Meta, a regra é **adiada e registrada** — sem marca
  no banco, então ela dispara sozinha quando a aprovação sair.
- **Cada disparo deixa marca** (`lembrete_enviado_em`, `followup_falta_em`,
  `pesquisa_enviada_em`, `alerta_sem_resposta_em`): é o que impede a varredura
  seguinte de repetir a mensagem. Falha de envio **não** marca — a próxima
  rodada tenta de novo.
- **Remarcar limpa as marcas de lembrete e follow-up** (Fase 10): quem já
  remarcou não continua sendo perseguido.
- **`AUTOMACOES_ATIVAS=false`** pausa todos os disparos sem deploy. É um
  interruptor de operação — útil, por exemplo, a partir de **1º/10/2026**, quando
  a Meta passa a cobrar também as respostas de serviço dentro da janela de 24 h
  (ETP2). As regras seguem fixas no código; o que a variável faz é parar a
  máquina, não reconfigurá-la.
- O painel mostra as regras ativas na aba Diagnóstico, para a clínica saber o que
  é enviado em seu nome sem precisar ler o código.

## LGPD e segurança (ETP15)

O que a Fase 14 acrescentou, item a item do que a etapa pede.

### Criptografia em repouso

`clientes.nome`, `email`, `tratamento` e `observacoes`, `mensagens.texto`,
`agendamentos.procedimento` e `observacao` e o segredo TOTP do 2FA são gravados
cifrados com **AES-256-GCM**, no formato auto-descritivo `enc:v1:<iv>.<tag>.<dados>`.

- A cifragem entra por uma **client extension do Prisma**, encadeada na mesma
  função que aplica o escopo por clínica (`escoparPorClinica`). Escrita é
  dirigida por modelo (`nome` de `usuarios`, `dentistas`, `tags` e `campanhas`
  **não** é cifrado — é usado em ordenação e chave única); leitura é dirigida
  pelo formato, então relacionamentos aninhados voltam decifrados de graça.
- **O telefone fica em claro**, de propósito: é a chave única por onde o webhook
  da Fase 4 acha o paciente e a base da estimativa de cidade por DDD da Fase 13.
- **Consequência assumida**: buscar paciente por nome deixou de caber no SQL. A
  busca do painel e do Kanban varre uma janela das conversas/cadastros mais
  recentes e filtra em memória depois de decifrar (`src/cripto/busca.ts`). Um
  índice cego por token normalizado fica anotado para a versão SaaS.

### Trilha de auditoria

Tabela `logs_auditoria`, alimentada por um interceptor global (sucesso) e um
exception filter global (falha) — o filtro existe porque **guards rodam antes de
interceptors**, então um 403 do `RolesGuard` nunca chegaria ao interceptor, e é
esse acesso negado que mais interessa numa trilha.

**A trilha nunca guarda o valor de um dado, só o nome dos campos tocados.** Uma
auditoria que copia o texto da mensagem viraria uma segunda base de dado de
saúde, normalmente com menos proteção que a primeira.

Entram: toda escrita autenticada, toda falha autenticada (leitura inclusive) e
**tudo** o que uma sessão de manutenção faz. Ficam de fora rota pública (o
webhook não tem usuário) e o que estiver marcado com `@SemAuditoria()`.

### Consentimento (ETP15 + ETP11)

O bot pede o aceite **antes da primeira pergunta**, com botões `Aceito` /
`Não aceito`. Recusa encerra a conversa e adianta a anonimização. Três respostas
fora dos botões escalam para humano **sem** presumir o aceite — o atendente
explica e registra na coluna direita do painel. O consentimento entrou no
critério de "cadastro completo" da Fase 5: paciente cadastrado antes desta fase
passa uma vez pelo bot só para aceitar.

### Política de retenção

Varredura de hora em hora (`LGPD_QUEUE`), com três prazos:

| Situação | Prazo padrão | Por quê |
| -------- | ------------ | ------- |
| Lead que nunca compareceu | 24 meses sem interação | virou registro de marketing, não de atendimento |
| Paciente já atendido | 60 meses | existe histórico clínico |
| Consentimento recusado | 30 dias | sem aceite não há base legal |

O que a política faz é **anonimizar**, não apagar a linha: apagar reescreveria as
métricas da ETP12 para trás — "quantos leads chegaram em março" mudaria de valor
a cada varredura. A cidade estimada pelo DDD é congelada antes de o telefone
virar pseudônimo, para o "leads por cidade" não mudar depois da anonimização.

`DELETE /api/lgpd/clientes/:id` faz o mesmo na hora, a pedido do titular, e
**exige motivo escrito** — que vai para a trilha. Desde o Lote 11 há botão no
painel: veja [Pedidos do titular](#pedidos-do-titular-lote-11).

### 2FA (TOTP)

RFC 6238 implementado no próprio repositório (`src/auth/totp.ts`, ~60 linhas de
HMAC e base32, validado contra os vetores de teste do RFC). SHA-1, 6 dígitos,
passo de 30 s: os únicos parâmetros que todo app autenticador lê sem
configuração manual. Dez códigos de recuperação de uso único, guardados como
hash.

Exigido de ADMIN e SUPERVISOR quando `EXIGIR_2FA_GESTAO=true` (padrão em
produção): enquanto não ativarem, o token deles só abre `/api/auth/me` e as
rotas do próprio 2FA, e o painel mostra a tela de ativação no lugar do resto.
Ativado, a tela segura os códigos de recuperação até a pessoa dizer que os
guardou; só então renova o acesso e abre o painel (Lote 17).

### Sessão em cookie httpOnly

O refresh token saiu do `localStorage` (migração adiada lá na Fase 2) e passou a
viajar em cookie `httpOnly; SameSite=Lax; Path=/api/auth`. Um XSS no painel
deixa de conseguir lê-lo; o access token continua só em memória, com 15 min.

### Acesso de manutenção

`POST /api/lgpd/manutencao` cria uma **conta descartável** com motivo escrito e
prazo (teto em `MANUTENCAO_MAX_HORAS`), devolvendo a senha uma única vez. Toda
requisição dessa sessão entra na trilha, leitura inclusive. Vencido, o login é
recusado na hora e a varredura desativa o usuário e revoga as sessões.

A conta de manutenção **não exige 2FA** mesmo tendo papel ADMIN: ela já é
limitada no tempo, auditada por inteiro e entregue uma única vez — obrigar o
cadastro de um app autenticador numa conta de quatro horas só empurraria o
suporte de volta para o velho "me passa a senha do admin".

### Verificação

`npm run verifica:lgpd -w @whatsapp-agent/api` monta o cenário completo contra a
API e o Postgres de verdade: cookie httpOnly, trilha sem valores, 2FA barrando e
liberando, retenção anonimizando quem passou do prazo e poupando quem não,
acesso de manutenção nascendo e vencendo, e 403 de atendente entrando na trilha.
Desde o Lote 11, também a cópia dos dados a pedido do titular: busca só na
própria empresa, .zip com tudo decifrado e a foto, entrega na trilha com o
motivo e recusa (409) depois da exclusão.

## Configuração da clínica e senhas (Fase 14.5)

### Horário de atendimento

Até esta fase, `horario_atendimento`, `fuso_horario` e os ids da Meta só
existiam via seed ou SQL — mudar o expediente, coisa que a recepção faz sozinha
em qualquer sistema, exigia um desenvolvedor. E o horário manda direto no
comportamento do bot (ETP11).

**Duas posturas opostas sobre o mesmo dado**, e é de propósito
(`atendimento/horario.ts`):

- `horarioDaClinica` (runtime) é **leniente**: JSON estranho no banco não pode
  derrubar o bot, então cai no padrão.
- `problemaNoHorario` (configuração) é **estrito**: cair no padrão em silêncio
  na hora de salvar seria o pior comportamento possível — a clínica
  configuraria o horário, o sistema aceitaria e continuaria atendendo em outro.

O validador recusa dia fora de 1–7, hora fora de `HH:MM`, fim antes do início,
janelas sobrepostas no mesmo dia (duas janelas são o intervalo de almoço;
sobrepostas são erro de digitação) e objeto vazio — que valeria como "não
configurado". A tela mostra explicitamente quando o que está valendo é o padrão
do sistema, e não uma escolha da clínica.

**Permissão dividida:** horário e fuso são **operação** (ADMIN ou SUPERVISOR);
os ids da Meta são **integração** (só ADMIN). Trocar o `phone_number_id` decide
de qual clínica o webhook acha que a mensagem é — não é campo para mexer junto
com o expediente. Número já vinculado a outra clínica devolve 409.

Desde o Lote 8 os ids da Meta saíram daqui: quem liga o número é o operador,
na área Plataforma (`PUT /api/plataforma/empresas/:id/whatsapp`, onde fica o
409). `PATCH /api/clinica` recusa esses campos com 400, para qualquer papel, e
o `verifica:configuracao` confere isso.

### Reset de senha

O 2FA da Fase 14 resolveu o caso do celular perdido (códigos de recuperação);
faltava o muito mais comum: esquecer a senha. `POST /api/usuarios/:id/senha`
(ADMIN) **gera** a senha no servidor e a mostra uma única vez — mesmo desenho da
credencial de manutenção da ETP15, então quem reseta entrega por um canal seguro
e não escolhe a senha de ninguém. As sessões abertas do usuário caem junto.

O usuário entra com ela e cai em **sessão restrita**: o token é válido, mas só
abre `/api/auth/me` e a troca de senha, até que ele escolha a sua. Sem isso, uma
senha que o administrador conhece continuaria valendo indefinidamente.

Sessão restrita é o mesmo mecanismo do 2FA obrigatório, generalizado nesta fase
(`@PermiteSessaoRestrita`): token válido que só serve para resolver a pendência
que o restringe. Resetar a própria senha é recusado — para isso existe a troca,
que exige a senha atual; permitir daria a um token roubado o poder de trocar a
senha sem conhecer a antiga. O canal em tempo real recusa a sessão restrita: as
conversas chegariam por ele (Lote 17).

A restrição vai dentro do access token, então resolver a pendência pede um token
novo (Lote 17). `POST /api/auth/senha` encerra todas as sessões e responde como
um login, com uma sessão já sem a restrição: a pessoa segue no painel sem entrar
de novo. Conta desativada, empresa inativa e manutenção vencida são recusadas
ali, senão a troca prorrogaria um acesso encerrado.

Troca de senha, reset e desativação **apagam** os refresh tokens em vez de
marcá-los como revogados. A marca fica para a rotação, em que um token repetido
indica vazamento e derruba tudo; um aparelho antigo que voltasse depois da troca
acionaria esse alarme e derrubaria a sessão nova.

### Cadastro da equipe (Lote 15)

O card Equipe, na aba Diagnóstico, cadastra quem vai usar o painel: nome,
e-mail, função e, com duas ou mais unidades, quais a pessoa atende. Só ADMIN. A
senha segue o reset: `POST /api/usuarios` a gera, mostra uma única vez e obriga
a troca no primeiro acesso; o corpo não aceita senha. O e-mail é único na
instalação inteira, porque o login não pergunta a empresa.

### Corrigir e desativar pessoas (Lote 16)

No mesmo card, **Editar** corrige nome, e-mail, função e unidades, e
**Desativar** (com confirmação) tira o acesso de quem saiu. Só ADMIN. Ninguém
muda o próprio e-mail, a própria função nem se desativa: a empresa ficaria sem
administrador, e um token roubado trancaria o dono da conta para fora.

- **Desativar** revoga as sessões, derruba o painel aberto, devolve para a fila
  as conversas que estavam com a pessoa e sugere a outra o que era sugerido a
  ela. A conta não é apagada: mensagens, notas e auditoria continuam com o nome,
  e **Reativar** devolve o acesso com a mesma senha. As conversas não voltam.
- **Trocar a função** reconecta o painel da pessoa já com a função nova. Quem
  passa a Profissional deixa de atender, e as conversas voltam para a fila.
- **Trocar o e-mail** muda só o login. A senha e a sessão aberta continuam.

O painel cai na hora, mas o access token já emitido vale até vencer (15 minutos
por padrão, `JWT_ACCESS_EXPIRES_IN_MINUTES`): a API não consulta o banco a cada
requisição.

Verificação: `npm run verifica:configuracao -w @whatsapp-agent/api`.

## Templates da Meta (ETP2/ETP14)

Fora da janela de 24 h **só template aprovado sai**. Esta parte foi aberta na
Fase 14.5, depois de uma revisão do código contra as ETPs mostrar dois buracos
que só apareciam ao tentar operar o sistema:

1. `templates_mensagem.status` nascia `PENDENTE` no seed e **nada no aplicativo
   mudava isso** — o único lugar do repositório que escrevia o campo era um
   script de teste. As três automações pagas da ETP14 ficavam inertes até
   alguém rodar SQL na mão.
2. O painel bloqueava o composer fora da janela avisando "só é possível
   responder com template" — e **não oferecia caminho nenhum** para enviar um.

**O que o sistema faz e o que não faz:** o cadastro e a aprovação continuam
sendo feitos no painel da Meta (decisão da ETP2 de ir direto, sem BSP). Aqui a
clínica **registra o resultado** e ajusta o texto de referência. Sincronizar com
a Message Templates API exigiria o negócio já verificado — fica para quando a
integração real existir.

**Duas validações antes de gravar**, as duas para evitar erro que só apareceria
tarde (`src/templates/placeholders.ts`):

- **Numeração:** `{{1}}`, `{{2}}`… sem pular nem começar fora do 1. A Meta
  recusa no cadastro, e descobrir isso lá é uma ida e volta de dias.
- **Quantidade nos templates de automação:** `lembrete_consulta` manda 3
  valores, `retorno_falta` e `pesquisa_satisfacao` mandam 2. Salvar um texto com
  outra quantidade só falharia na véspera da consulta de alguém, e a automação
  não teria como avisar a tempo. Um teste cruza esse mapa com os construtores de
  `automacoes/regras.ts`, então mudar um lado sem o outro quebra a suíte.

Os três templates usados por automação são protegidos contra remoção: apagar um
desligaria a regra em silêncio.

No painel, a caixa de envio fora da janela mostra **a prévia do texto final**
com os valores no lugar. Template é mensagem paga e não dá para corrigir depois
de enviada, então o atendente vê o que o paciente vai receber antes de enviar.
O envio dentro da janela não é bloqueado pela API (a Meta permite, e há caso
legítimo) — quem decide não oferecer o botão ali é a interface, porque dentro da
janela o texto livre é gratuito.

Verificação: `npm run verifica:templates -w @whatsapp-agent/api`.

## Várias empresas na mesma instalação (Lote 8)

Uma instalação atende várias empresas, cada uma com o próprio número do
WhatsApp, a própria equipe e os próprios dados (o escopo por clínica descrito
acima). Quem cadastra e liga as empresas é o **operador da plataforma**: uma
marca no usuário (`usuarios.operador`), à parte do papel que ele tem dentro da
própria empresa. Para ele aparece a aba Plataforma.

- **Quem é operador.** O seed marca o admin que cria quando ainda não há
  nenhum operador. Dar ou tirar a marca de outra pessoa só pelo servidor:

  ```bash
  docker compose exec api npm run operador -w @whatsapp-agent/api -- pessoa@empresa.com
  docker compose exec api npm run operador -w @whatsapp-agent/api -- pessoa@empresa.com --remover
  ```

  Não há rota que dê a marca: quem entra no painel de uma empresa não vira
  dono das outras. Com `EXIGIR_2FA_GESTAO=true` (o padrão em produção), a área
  exige o segundo fator ativo.
- **Nova empresa.** Plataforma → Nova empresa: nome, endereço (opcional, gerado
  do nome), roteiro padrão do bot e o primeiro administrador. A empresa nasce
  com o horário, as etiquetas, a campanha "Orgânico" e os modelos de mensagem
  padrão, os mesmos do seed. A senha provisória do admin aparece **uma vez
  só**, e ele é obrigado a trocá-la no primeiro acesso.
- **WhatsApp da empresa.** Botão WhatsApp na linha da empresa: phone number ID,
  WABA ID e, se ela tiver, o token próprio da Meta. O token fica cifrado no
  banco e nunca volta para a tela; sem ele, a empresa usa o `META_ACCESS_TOKEN`
  da plataforma (um token de Usuário do Sistema com acesso à WABA dela serve a
  várias empresas). "Conferir na Meta" roda a conferência do `meta:conferir`
  com as credenciais daquela empresa. Um número só pode estar em uma empresa,
  e na configuração da própria empresa os ids da Meta aparecem só para
  leitura.
- **Cada empresa responde pelo próprio número.** O webhook acha a empresa pelo
  `phone_number_id`, e o envio sai pelo número e pelo token dela. Empresa sem
  número ligado não recebe nada, e o envio dela falha com o motivo escrito em
  vez de sair pelo número de outra.
- **Desativar.** Desativada, a empresa não entra no painel (as sessões abertas
  são revogadas; o token de acesso já emitido vale até expirar, 15 minutos por
  padrão), as mensagens para o número dela são descartadas, nada sai pelo
  WhatsApp dela e ela fica fora das automações. Nada é apagado: reativar
  devolve tudo como estava. O operador não desativa a empresa da própria
  conta.
- **Trilha.** Tudo o que o operador faz entra na trilha de auditoria da
  empresa afetada, com o nome dos campos e nunca os valores.

`verifica:tenant` confere, com o `MetaApiClient` de verdade e uma Graph de
mentira, que cada empresa envia pelo próprio número e com o próprio token.
`simula:webhook` cria uma segunda empresa temporária e confere que o mesmo
telefone vira um cliente e uma conversa em cada uma, com o bot de cada empresa
respondendo na conversa dela.

## Uso e custo por empresa (Lote 9)

Na aba Plataforma, a seção **Uso e custo** mostra o que cada empresa usou no
mês escolhido e quanto isso custou na Meta: a base para cobrar as empresas e
decidir quem paga a conta da Meta.

- **O que entra.** Por empresa: conversas abertas no mês, mensagens recebidas,
  enviadas (aceitas pela Meta) e recusadas; notas internas e envio em curso
  ficam fora. O custo é a mesma estimativa do painel de cada empresa: as
  mensagens que a Meta marcou como cobradas, vezes o preço da categoria em
  `META_PRECO_*`. Mensagem já aceita e ainda sem o `pricing` do callback de
  status aparece como "aguardando a Meta": o custo pode subir quando ele
  chegar. O detalhe da empresa abre o custo por categoria.
- **O mês fecha no fuso de cada empresa.** Uma mensagem às 23:30 do último dia
  do mês em Manaus é desse mês, mesmo que em São Paulo já seja o seguinte. Sem
  mês escolhido vale o mês corrente de São Paulo.
- **Teto.** `META_ALERTA_CUSTO_MES` é o teto padrão. O botão Teto, na linha da
  empresa, grava um teto só dela: 0 tira o aviso dela, e "Usar o padrão" volta
  ao do `.env`. Passou do teto, a linha fica marcada aqui e o painel da própria
  empresa avisa. **Só avisa**: nada deixa de sair.
- **Planilha.** "Baixar planilha" gera `uso-e-custo-AAAA-MM.csv`, que abre
  direto no Excel em português (separador `;`, vírgula decimal, UTF-8 com
  BOM): uma linha por empresa, com mensagens e reais por categoria, teto e se
  passou dele, e uma linha de total. Empresa desativada continua na planilha
  do mês em que usou.
- **É estimativa.** A Meta diz se cobra e em qual categoria, não o valor. Antes
  de cobrar alguém, confira com a fatura da Meta e com a moeda da WABA
  (`meta:conferir`).
- **Trilha.** Ver o uso, baixar a planilha e mudar o teto entram na trilha. A
  mudança de teto vai para a trilha da empresa com o valor de antes e o de
  depois: é o combinado de cobrança, não um segredo.

`verifica:tenant` cria uma empresa em São Paulo e outra em Manaus, grava
mensagens dos dois lados da virada do mês e confere que cada uma conta o mês
no próprio fuso e contra o próprio teto, sem somar o que é da outra.

## Vindo de outra plataforma (Lote 10)

Para a empresa que já atende por outro sistema. O passo a passo da troca,
conferido com a documentação da Meta, está em
[docs/troca-de-plataforma.md](docs/troca-de-plataforma.md); os modelos das
planilhas, em [docs/importacao/](docs/importacao/).

- **Importação.** Na Plataforma, botão Importar na linha da empresa (ou
  `npm run importar -w @whatsapp-agent/api`): planilha de clientes e/ou do
  histórico de conversas, em CSV do Excel. Simula antes e só grava quando
  confirmam. Cliente novo entra com origem "Importado"; quem já existe só
  ganha o que está em branco e as etiquetas que faltam. O consentimento não
  vem junto (o bot pede no primeiro contato), e quem passou do prazo de
  guarda da LGPD fica de fora.
- **Histórico.** Fica em `mensagens_importadas`, cifrado e só para leitura, e
  aparece na conversa como "Ver antes da troca". Não entra em métrica nem no
  uso e custo; a anonimização o apaga. Importar de novo não duplica.
- **Desfazer** a importação mais recente, enquanto ninguém que ela criou
  conversou, agendou ou foi alterado aqui.
- **Lado a lado.** Ligado pelo operador no WhatsApp da empresa, enquanto a
  plataforma anterior ainda responde no mesmo número: tudo o que chega é
  guardado e aparece no painel, mas bot, IA, automações e avisos não mandam
  nada; só a equipe envia. O painel da empresa mostra um aviso no topo.

`verifica:tenant` importa em duas empresas e confere que cada uma só vê e só
desfaz o que é dela, que nome e histórico ficam cifrados no banco e que o
lado a lado tira a empresa das automações.

## Pedidos do titular (Lote 11)

Quando um cliente pede os próprios dados ou a exclusão deles (LGPD, art. 18).
Cada empresa é a **controladora** dos dados dos seus clientes; a plataforma é a
operadora (`OPERADOR_*` no `.env`, na política de privacidade pública).

- **Quem responde pelos dados.** Em Configuração da empresa, só o ADMIN
  preenche razão social, CPF ou CNPJ (o CNPJ com letras, que vale desde
  julho de 2026, também é conferido pelo dígito), encarregado e contato para
  pedidos de dados (art. 9 e 41). O que faltar aparece como aviso ali e na
  tela de LGPD.
- **Achar a pessoa.** Tela de LGPD, seção "Pedidos do titular" (só ADMIN):
  telefone com DDD, com ou sem o nono dígito, ou parte do nome. O telefone é
  buscado no banco pelos 8 últimos dígitos; o nome é filtrado depois de
  decifrado, nos 5.000 cadastros mais recentes, com aviso quando chega a esse
  limite. Cadastro já anonimizado não aparece.
- **Baixar os dados.** `POST /api/lgpd/clientes/:id/exportacao` com motivo
  escrito devolve um .zip:
  - `declaracao.html`, para a pessoa ler sem internet (art. 19, II): quem
    responde, o que está guardado, de onde veio, para quê, o texto exato do
    consentimento aceito, com quem foi compartilhado (Meta e provedor sempre;
    servidor de IA e de transcrição só se valem para esta pessoa e estão
    configurados), por quanto tempo fica, os direitos do art. 18 e o histórico
    completo;
  - `dados.json`, a cópia completa em formato que outro sistema lê
    (art. 19, §3);
  - `arquivos/`, as fotos, áudios e documentos que ainda estão no disco.

  Ficam de fora o nome de quem é da equipe (as mensagens dizem só "equipe" ou
  "bot"), as notas internas do fluxo, as sugestões do assistente que ninguém
  enviou e a trilha de auditoria. A entrega vai para a trilha com o motivo.
  Cadastro anonimizado é 409: não há mais dado pessoal a entregar
  (art. 18, §7).
- **Apagar a pedido do titular.** Mesmo lugar, com confirmação: usa o
  `DELETE /api/lgpd/clientes/:id` que já existia, agora com botão.

O .zip é montado sem dependência nova (deflate do Node e CRC-32 próprio), um
arquivo por vez, sem ZIP64: o que passaria de 65.535 arquivos ou 4 GB é
recusado antes (413). A declaração é um modelo: antes do uso real, a revisão
jurídica da empresa confere o texto, como a política de privacidade pública.

## Testes do painel

O frontend usa **vitest + testing-library** (`apps/web`), com jsdom. `npm test`
na raiz roda as duas suítes; `npm run test:web` roda só o painel, `npm run
test:api` só a API.

## Deploy

**Todas as fases da ordem de implementação estão concluídas** (1–15, mais a
14.5). O runbook completo — servidor, Cloudflare, primeiro deploy, atualização,
rollback, staging, backup, monitoramento e mídia — está em
[`deploy/README.md`](deploy/README.md).

Resumo do que existe: imagens de produção multi-stage, `docker-compose.prod.yml`
com Nginx na frente e nada mais publicado no host, staging no mesmo servidor com
projeto compose próprio, backup diário com teste semanal de restauração, vigia
local e CI/CD no GitHub Actions.

O que falta não é código: a integração com a Meta (ETP2 — número exclusivo,
token permanente, verificação do negócio) nunca foi exercida de verdade, e é o
único bloqueio restante.

## Armadilhas conhecidas do ambiente

**Binários nativos do rollup e a diferença musl/glibc.** O desenvolvimento roda
dentro do container `node:20-alpine` (musl) e o CI roda no runner Ubuntu
(glibc). O npm só grava no `package-lock.json` o binário opcional da plataforma
em que o install rodou, então um lock gerado no container fazia o `npm ci` do CI
subir sem `@rollup/rollup-linux-x64-gnu` e o vitest quebrar ao carregar o rollup
(npm/cli#4828). Por isso os **dois** binários são declarados explicitamente em
`optionalDependencies` na raiz, com a versão fixa.

Ao atualizar o vite ou o rollup, **atualize essas duas versões junto** — o
binário nativo precisa casar com a versão do rollup que o vite traz. Para
descobrir qual é:

```bash
grep -A2 '"node_modules/rollup"' package-lock.json | grep version
```

## Decisões técnicas tomadas até aqui

- **Prisma** como camada de acesso ao banco, com migrations versionadas e uma
  client extension que aplica o filtro por `clinica_id` do multi-tenant (ver
  "Escopo por clínica em runtime").
- **Escopo por `clinica_id` vindo do token**, nunca do corpo da requisição — é o
  que impede um admin de uma clínica de enxergar usuários de outra quando o
  produto virar SaaS.
- **Validação de env com zod** no boot: a API não sobe com configuração
  incompleta em vez de falhar em produção na primeira requisição.
- **Proxy do Vite** para `/api` e `/socket.io`: em desenvolvimento o browser só
  fala com `localhost:5173`, então não há CORS no caminho.
- **Uma imagem Docker de desenvolvimento** para API e painel (npm workspaces).
  Dockerfiles multi-stage de produção entram na Fase 15 (ETP16).
- **JWT curto (15 min) + refresh token opaco de 7 dias**, guardado no banco só
  como hash SHA-256 e rotacionado a cada uso. Reapresentar um refresh já
  revogado é tratado como vazamento: todas as sessões do usuário caem.
- **E-mail único globalmente**, para que o login seja só e-mail + senha, sem
  pedir a clínica. Cada e-mail pertence a uma única clínica.
- **`bcryptjs` em vez de `bcrypt`**: o pacote nativo exige toolchain de build no
  Alpine, e o volume de logins aqui não justifica esse custo de infra.
- **Access token só em memória no painel**; apenas o refresh token vai para o
  `localStorage`. Migrar para cookies httpOnly é parte da Fase 14 (LGPD).
