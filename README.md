# Agente de Gerenciamento de WhatsApp — Clínica Odontológica

Backend NestJS + painel React para atendimento de leads de WhatsApp, seguindo o
plano de etapas ETP1–ETP16 documentado no Notion.

> **Status:** Fases 1 (Infra & scaffolding) e 2 (Auth & papéis) concluídas.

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
docker compose exec api npm run seed -w @whatsapp-agent/api   # cria clínica + admin
```

O seed cria a clínica inicial e o usuário administrador
(`admin@clinica.local` / `admin12345` por padrão — troque em `.env`). É
idempotente: rodar de novo não duplica nem sobrescreve senha.

- Painel: <http://localhost:5173>
- API: <http://localhost:3000/api>
- Health: <http://localhost:3000/api/health>

O painel pede login e, autenticado, mostra o estado de Postgres, Redis e da
fila, a equipe da clínica (ADMIN/SUPERVISOR) e um botão que exercita o caminho
completo `HTTP → BullMQ (Redis) → worker → Socket.io → navegador`.

Comandos úteis:

```bash
docker compose logs -f api web    # logs
docker compose down               # parar
docker compose down -v            # parar e apagar os volumes (banco zerado)
docker compose exec api npm test -w @whatsapp-agent/api   # testes
docker compose exec api node scripts/smoke.mjs            # smoke ponta a ponta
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
  prisma/schema.prisma     clínicas, usuários e refresh tokens (demais tabelas: Fase 3)
  prisma/seed.ts           clínica inicial + usuário ADMIN
  src/config               validação de env (zod) e configuração tipada
  src/auth                 login, refresh, guards de JWT e papéis
  src/usuarios             CRUD de usuários da clínica (restrito por papel)
  src/prisma               PrismaService + healthcheck do banco
  src/redis                cliente ioredis compartilhado
  src/queue                BullMQ: fila `system`, worker e serviço de enfileiramento
  src/realtime             gateway Socket.io (handshake autenticado)
  src/health               readiness/liveness
  src/system               endpoints de diagnóstico
apps/web                   painel React + Vite
  src/lib/api.ts           fetch autenticado com refresh automático
  src/contexts             sessão do usuário
docker-compose.yml         postgres, redis, api, web
Dockerfile.dev             imagem única de desenvolvimento (node:20-alpine)
```

## Endpoints

| Método | Rota                     | Acesso            | Descrição                                        |
| ------ | ------------------------ | ----------------- | ------------------------------------------------ |
| GET    | `/api/health/live`       | público           | Liveness                                         |
| GET    | `/api/health`            | público           | Readiness: Postgres, Redis e fila (200 / 503)    |
| POST   | `/api/auth/login`        | público           | Devolve access + refresh token e o usuário       |
| POST   | `/api/auth/refresh`      | público           | Rotaciona o refresh token                        |
| POST   | `/api/auth/logout`       | público           | Revoga o refresh token                           |
| GET    | `/api/auth/me`           | autenticado       | Perfil do usuário logado                         |
| POST   | `/api/auth/senha`        | autenticado       | Troca a própria senha (derruba as outras sessões)|
| GET    | `/api/usuarios`          | ADMIN, SUPERVISOR | Usuários da clínica                              |
| POST   | `/api/usuarios`          | ADMIN             | Cria usuário                                     |
| PATCH  | `/api/usuarios/:id`      | ADMIN             | Altera nome, papel ou situação                   |
| POST   | `/api/system/queue-ping` | ADMIN             | Enfileira um job de teste                        |

Toda rota é fechada por padrão: o `JwtAuthGuard` é global e só libera o que
estiver marcado com `@Public()`.

Eventos de socket: `system:hello` (na conexão autenticada), `system:pong`
(resposta a `system:ping`), `system:queue-processed` (emitido pelo worker),
`system:unauthorized` (handshake sem token válido, seguido de desconexão).

## Variáveis de ambiente

Descritas em `.env.example`. As chaves `META_*` já estão declaradas mas só
passam a ser usadas na Fase 4. `JWT_SECRET` é obrigatória e exige no mínimo 32
caracteres — em produção, gere com `openssl rand -hex 32`.

## Próximas fases

Ordem completa no Notion ("Ordem de Implementação"). Em seguida:

3. Schema do banco — Clientes, Conversas, Mensagens, Campanhas, Templates (ETP4)
4. Ingestão do webhook da Meta — assinatura, dedup por `message_id` (ETP2/ETP5)
5. Identificação do lead e atribuição de origem (ETP5/ETP10)

## Decisões técnicas tomadas até aqui

- **Prisma** como camada de acesso ao banco (migrations versionadas e client
  extensions, que serão usadas para aplicar o filtro por `clinica_id` do
  multi-tenant). O schema tem só o necessário para a autenticação; as tabelas de
  negócio entram na Fase 3.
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
