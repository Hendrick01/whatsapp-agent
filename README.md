# Agente de Gerenciamento de WhatsApp — Clínica Odontológica

Backend NestJS + painel React para atendimento de leads de WhatsApp, seguindo o
plano de etapas ETP1–ETP16 documentado no Notion.

> **Status:** Fase 1 (Infra & scaffolding) da "Ordem de Implementação".
> Nenhuma regra de negócio foi implementada ainda — o que existe aqui é a base
> técnica com todas as peças conversando entre si.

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
```

- Painel: <http://localhost:5173>
- API: <http://localhost:3000/api>
- Health: <http://localhost:3000/api/health>

O painel da Fase 1 mostra o estado de Postgres, Redis e da fila, o id do socket
conectado e um botão que exercita o caminho completo
`HTTP → BullMQ (Redis) → worker → Socket.io → navegador`.

Comandos úteis:

```bash
docker compose logs -f api web    # logs
docker compose down               # parar
docker compose down -v            # parar e apagar os volumes (banco zerado)
docker compose exec api npm test -w @whatsapp-agent/api   # testes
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
  prisma/schema.prisma     schema do banco (modelos entram na Fase 3 / ETP4)
  src/config               validação de env (zod) e configuração tipada
  src/prisma               PrismaService + healthcheck do banco
  src/redis                cliente ioredis compartilhado
  src/queue                BullMQ: fila `system`, worker e serviço de enfileiramento
  src/realtime             gateway Socket.io
  src/health               readiness/liveness
  src/system               endpoints de diagnóstico
apps/web                   painel React + Vite
docker-compose.yml         postgres, redis, api, web
Dockerfile.dev             imagem única de desenvolvimento (node:20-alpine)
```

## Endpoints da Fase 1

| Método | Rota                     | Descrição                                          |
| ------ | ------------------------ | -------------------------------------------------- |
| GET    | `/api/health/live`       | Liveness (200 enquanto o processo estiver de pé)   |
| GET    | `/api/health`            | Readiness: Postgres, Redis e fila (200 / 503)      |
| POST   | `/api/system/queue-ping` | Enfileira um job de teste e devolve o `jobId`      |

Eventos de socket: `system:hello` (na conexão), `system:pong` (resposta a
`system:ping`), `system:queue-processed` (emitido pelo worker).

## Variáveis de ambiente

Descritas em `.env.example`. As chaves `META_*` e `JWT_*` já estão declaradas
mas só passam a ser usadas nas Fases 2 e 4.

## Próximas fases

Ordem completa no Notion ("Ordem de Implementação"). Em seguida:

2. Auth & papéis — JWT + roles Admin/Supervisor/Atendente/Dentista (ETP15)
3. Schema do banco — migrations com `clinica_id` em toda tabela (ETP4)
4. Ingestão do webhook da Meta — assinatura, dedup por `message_id` (ETP2/ETP5)

## Decisões técnicas tomadas nesta fase

- **Prisma** como camada de acesso ao banco (migrations versionadas e client
  extensions, que serão usadas para aplicar o filtro por `clinica_id` do
  multi-tenant). O `schema.prisma` está propositalmente sem modelos: eles são a
  Fase 3.
- **Validação de env com zod** no boot: a API não sobe com configuração
  incompleta em vez de falhar em produção na primeira requisição.
- **Proxy do Vite** para `/api` e `/socket.io`: em desenvolvimento o browser só
  fala com `localhost:5173`, então não há CORS no caminho.
- **Uma imagem Docker de desenvolvimento** para API e painel (npm workspaces).
  Dockerfiles multi-stage de produção entram na Fase 15 (ETP16).
