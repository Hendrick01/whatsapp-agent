# Deploy (Fase 15 / ETP16)

Um VPS Ubuntu com tudo em Docker Compose: Nginx na frente, API, Postgres e
Redis atras. HTTPS termina no Nginx com certificado de origem do Cloudflare.

Arquivos desta pasta:

| Arquivo | Para que serve |
| --- | --- |
| `Dockerfile.api` | Imagem da API. Tres estagios; o `build` tambem roda migrations e seed. |
| `Dockerfile.web` | Build do painel + Nginx que serve o painel e faz proxy da API. |
| `nginx/templates/painel.conf.template` | Servidor HTTP/HTTPS, proxy de `/api` e `/socket.io`, cache do SPA. |
| `nginx/incluir/` | Cabecalhos de proxy, cabecalhos de seguranca e faixas do Cloudflare. |
| `scripts/prod.sh` / `scripts/staging.sh` | Atalhos do `docker compose` de cada ambiente. |
| `scripts/backup.sh` | Backup diario do banco. |
| `scripts/testa-restauracao.sh` | Restaura o backup em um banco descartavel e confere. |
| `scripts/restaura.sh` | Restauracao de verdade, por cima do banco em uso. |
| `scripts/vigia.sh` | Checagem local: containers, saude, disco e frescor do backup. |
| `scripts/instala-cron.sh` | Poe vigia, backup e teste de restauracao no cron. |
| `scripts/atualiza-ips-cloudflare.sh` | Regenera as faixas de IP do Cloudflare. |
| `certs/` | `origin.pem` e `origin.key`. **Nao vao para o git.** |

O compose fica na raiz: `docker-compose.prod.yml`.

## 1. Preparar o servidor

Ubuntu LTS, com Docker e o plugin do Compose:

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker "$USER"   # relogue depois disto
```

Firewall aberto so no necessario — o Postgres e o Redis **nao** sao publicados
no host, entao nao precisam (nem devem) de porta liberada:

```bash
sudo ufw allow 22/tcp && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp
sudo ufw enable
```

## 2. Cloudflare

1. Aponte o subdominio (ex.: `painel.suaclinica.com.br`) para o IP do servidor,
   com o proxy **ligado** (nuvem laranja).
2. SSL/TLS em **Full (strict)**. `Flexible` deixaria o trecho Cloudflare→servidor
   em HTTP puro, que e onde a senha do atendente passa.
3. Gere um **Origin Certificate** (SSL/TLS → Origin Server) e salve no servidor:

```bash
mkdir -p deploy/certs
nano deploy/certs/origin.pem   # cole o certificado
nano deploy/certs/origin.key   # cole a chave privada
chmod 600 deploy/certs/origin.key
```

## 3. Primeiro deploy

```bash
git clone <repo> whatsapp-agent && cd whatsapp-agent
cp .env.production.example .env.production
chmod 600 .env.production
nano .env.production            # ver os comandos de geracao de segredo no topo do arquivo
./deploy/scripts/prod.sh up -d --build
./deploy/scripts/prod.sh ps
```

Depois que tudo estiver `healthy`, crie a clinica e o primeiro admin:

```bash
./deploy/scripts/prod.sh run --rm migrate npm run seed -w @whatsapp-agent/api
```

**Entre e troque a senha do admin imediatamente** — a senha do seed e publica,
esta neste repositorio. Em producao `EXIGIR_2FA_GESTAO` vale `true`, entao o
admin cai em **sessao restrita** ate ativar o segundo fator: a primeira tela
util e Seguranca → verificacao em duas etapas. Guarde os codigos de recuperacao
fora do servidor.

Por fim, aponte o webhook da Meta para `https://<seu-dominio>/api/webhooks/whatsapp`
usando o mesmo `META_VERIFY_TOKEN` do `.env.production`.

## 4. Atualizar

```bash
git pull
./deploy/scripts/prod.sh up -d --build
./deploy/scripts/prod.sh ps
```

O servico `migrate` roda `prisma migrate deploy` e **precisa terminar bem** para
a API subir. Migration que falha aparece como servico que falhou, e nao como API
reiniciando em laco.

## 5. Rollback

```bash
git checkout <commit-ou-tag-anterior>
./deploy/scripts/prod.sh up -d --build
```

**Cuidado com o banco:** `migrate deploy` so anda para a frente. Voltar o codigo
para antes de uma migration que ja rodou funciona quando a mudanca foi aditiva
(coluna nova que o codigo antigo ignora) e **nao** funciona quando ela removeu ou
renomeou algo. Nesse caso o caminho e restaurar o backup (secao 8).

## 6. Operacao do dia a dia

```bash
./deploy/scripts/prod.sh logs -f api        # logs da API
./deploy/scripts/prod.sh ps                 # o que esta de pe e saudavel
./deploy/scripts/prod.sh restart api        # reiniciar so a API
curl -fsS https://<dominio>/api/health      # Postgres, Redis e as duas filas
```

Os dados vivem em dois volumes Docker (`pgdata`, `redisdata`) — `down` normal
nao os apaga, mas **`down -v` apaga**, e leva o banco junto.

Para pausar os disparos pagos da Meta sem deploy, mude `AUTOMACOES_ATIVAS=false`
no `.env.production` e rode `./deploy/scripts/prod.sh up -d api` (o `restart`
sozinho nao rele o arquivo de ambiente).

## 7. Staging

Staging sobe no **mesmo servidor**, com outro nome de projeto compose — o que
lhe da containers, rede e **volumes proprios**. Nao ha caminho pelo qual ele
escreva no banco da clinica.

```bash
cp .env.staging.example .env.staging && chmod 600 .env.staging
nano .env.staging
./deploy/scripts/staging.sh up -d --build
```

No Cloudflare, aponte `staging.<dominio>` para o mesmo IP, tambem com proxy
ligado. A porta e **8443**, uma das portas HTTPS que o Cloudflare aceita como
origem — e assim staging nao disputa a 443 com a producao. Se o Origin
Certificate for curinga (`*.<dominio>`), ele cobre os dois; se nao for, gere um
segundo e monte em `deploy/certs`.

Tres coisas que o `.env.staging.example` ja traz e nao devem ser mexidas:

- **nunca o `META_ACCESS_TOKEN`/`META_PHONE_NUMBER_ID` da producao.** Staging
  apontando para o numero real manda mensagem de teste para paciente de verdade,
  e cada uma delas e cobrada;
- **`AUTOMACOES_ATIVAS=false`**, pelo mesmo motivo: lembrete, follow-up de falta
  e pesquisa sao disparos automaticos e pagos;
- **segredos proprios** (`JWT_SECRET`, `CRIPTO_CHAVE`, senhas). Um token emitido
  no staging nao pode valer na producao.

E **nao restaure o backup de producao no staging**: seria copiar prontuario para
o ambiente menos protegido dos dois. O teste de restauracao abaixo existe
justamente para nao precisar disso.

## 8. Backup e restauracao

### Como funciona

`backup.sh` gera dois arquivos por execucao:

- `db-<data>.dump` — `pg_dump` em formato custom (comprimido, restauravel
  seletivamente);
- `db-<data>.meta` — data, tamanho, **sha256** do dump e a **digital da
  `CRIPTO_CHAVE`**.

A digital existe porque banco restaurado com a chave errada e banco ilegivel: os
campos sensiveis da ETP15 sao AES-256-GCM e nao ha como recuperar sem a chave
exata. Ela e um sha256 truncado — identifica a chave sem guarda-la.

**A `CRIPTO_CHAVE` nao entra no backup, de proposito.** Junta-la ao dump
anularia a criptografia em repouso exatamente na copia que sai do servidor.
Guarde-a em um gerenciador de senhas, com o `.env.production`, fora do servidor.
Backup sem a chave e um arquivo inutil; chave junto do backup e um cofre com a
chave colada na porta.

### Instalar

```bash
sudo ./deploy/scripts/instala-cron.sh
```

Vigia a cada 5 minutos, backup todo dia as 03:00 e teste de restauracao aos
domingos as 04:00, com log em `/var/log/whatsapp-agent-backup.log` e rotacao
semanal.

### Testar (o que a ETP16 pede)

```bash
./deploy/scripts/testa-restauracao.sh                    # o backup mais recente
./deploy/scripts/testa-restauracao.sh /caminho/db-*.dump # um especifico
```

Levanta um Postgres **descartavel**, restaura ali, confere e destroi. Nunca toca
na producao nem no staging. O que ele verifica, do mais burro ao mais util:

1. o sha256 bate com o `.meta` (o arquivo nao apodreceu no disco);
2. a digital da chave bate (a chave em maos abre este backup);
3. o `pg_restore` termina;
4. o banco restaurado passa no `verifica:restauracao`: todas as migrations do
   repositorio aplicadas, clinica e usuario presentes, e um campo cifrado que
   **realmente abre** com a `CRIPTO_CHAVE` atual.

Sai com codigo 1 quando qualquer uma falha — e o que faz o cron reclamar.

O passo 4 roda dentro da imagem `migrate` **do deploy atual**, entao ele responde
a pergunta certa: "o codigo que esta no ar consegue ler este backup?".

### Restaurar de verdade

```bash
./deploy/scripts/restaura.sh /var/backups/whatsapp-agent/db-<data>.dump
```

Apaga o banco em uso e poe o backup no lugar. Pede confirmacao digitada, e antes
de qualquer coisa **tira um dump do estado atual** — restaurar por engano nao
pode ser caminho sem volta.

### Levar para fora do servidor

O backup mora no mesmo disco que o banco: incendio, disco morto ou VPS apagado
levam os dois. Copie para fora — `rclone`, `restic` ou um `scp` no cron para
outra maquina. Isto **ainda nao esta automatizado** e e a lacuna conhecida desta
parte.

## 9. Monitoramento

Tres camadas, porque nenhuma sozinha responde o que interessa.

### De fora: alerta de uptime

Aponte um monitor externo (UptimeRobot, Better Stack, Healthchecks.io) para:

```
https://<dominio>/api/health
```

**Nao** para `/healthz`. O `/healthz` e do Nginx e responde `ok` mesmo com a API
caida — foi exatamente o que aconteceu ao testar o vigia. O `/api/health` checa
Postgres, Redis e as duas filas do BullMQ, e devolve **503** quando alguma
dependencia esta fora.

### De dentro: `vigia.sh`

Roda no cron a cada 5 minutos e olha o que o monitor de fora nao ve:

- container parado ou reiniciando em laco (o painel pode seguir de pe enquanto a
  API cai e sobe);
- dependencia fora, dizendo **qual**;
- disco acima de 85%;
- **backup mais velho que 36 h** — backup que falha em silencio so aparece no dia
  em que for preciso.

Para receber os alertas, acrescente ao `.env.production`:

```bash
ALERTA_WEBHOOK_URL=https://hooks.slack.com/services/...   # ou Discord, Mattermost...
```

O corpo enviado traz `text` e `content` no mesmo JSON: o Slack le o primeiro, o
Discord o segundo, e o script serve aos dois sem configuracao extra. Alertas
repetidos sao segurados por 60 minutos (`ALERTA_INTERVALO_MINUTOS`) — alerta que
chega de 5 em 5 minutos vira alerta que ninguem le.

Sem `ALERTA_WEBHOOK_URL` o vigia so escreve no log, e log que ninguem le nao e
monitoramento.

### Logs

Cada container gira em 5 arquivos de 10 MB (`json-file`), o que impede o caso
mais comum de morte de um VPS pequeno: log crescendo ate encher o disco.

```bash
./deploy/scripts/prod.sh logs -f api          # ao vivo
./deploy/scripts/prod.sh logs --tail 200 web
tail -f /var/log/whatsapp-agent-backup.log    # vigia, backup e restauracao
```

**Log centralizado (Loki/Grafana) ficou de fora**, e e uma lacuna consciente: em
um servidor so, com um container de cada, `docker logs` responde as mesmas
perguntas, e a pilha de observabilidade custaria mais memoria do que a aplicacao.
Quando existir mais de um servidor — ou quando o produto virar SaaS — isso muda.

## 10. Endurecimento opcional

Recusar quem chega direto no IP do servidor, contornando o Cloudflare:

```bash
cp deploy/nginx/incluir/somente-cloudflare.conf.exemplo \
   deploy/nginx/incluir/somente-cloudflare.conf
# acrescente no bloco server de 443 do painel.conf.template:
#   include /etc/nginx/incluir/somente-cloudflare.conf;
./deploy/scripts/prod.sh up -d --build web
```

Nao vem ligado porque um erro aqui tranca a clinica para fora.

Rode `./deploy/scripts/atualiza-ips-cloudflare.sh` de tempos em tempos e confira
o `git diff`: faixa nova que ficar de fora faz o Nginx tratar visitante real
como se fosse o proxy — e, com o arquivo acima ligado, recusa-lo.

## 11. CI/CD

`.github/workflows/ci.yml` roda a cada push e PR, em tres trabalhos: qualidade
(lint, testes, build), imagens (os dois Dockerfiles constroem) e **integracao**,
que sobe a stack de producao de verdade, semeia, faz login pelo Nginx e roda o
ciclo de backup e restauracao. O terceiro existe porque nada disso e exercitado
por teste unitario: quem quebra um Dockerfile, o Nginx ou o script de backup so
descobriria no servidor.

`.github/workflows/deploy.yml` atualiza o servidor em tag `v*` ou por acionamento
manual, tirando um backup antes (o deploy roda migrations, e migration nao volta
sozinha) e conferindo a saude depois. Fica **inerte** ate existirem os segredos
`DEPLOY_HOST`, `DEPLOY_USUARIO`, `DEPLOY_CHAVE`, `DEPLOY_CAMINHO` e a variavel
`DEPLOY_HABILITADO=true`.

Nada disso roda enquanto o repositorio nao estiver no GitHub — hoje ele e local,
sem remote.

## 12. Midia recebida

Desde a Fase 4 o webhook so entregava um `media_id` e o painel mostrava o nome
do arquivo: paciente que mandava foto do dente ficava invisivel. Agora o arquivo
e baixado da Meta por uma fila propria, gravado no volume `midia` e exibido na
conversa.

- **Volume local, nao objeto na nuvem.** Uma clinica cabe folgada no disco de um
  VPS, o arquivo entra no mesmo backup diario e nao ha mais uma credencial para
  vazar. Trocar por S3 depois e trocar duas chamadas de disco no `MidiaService`.
- **Nada e servido publicamente.** O arquivo sai por `GET /api/mensagens/:id/arquivo`,
  autenticado e escopado pela clinica do token; o painel busca com o token e
  monta um `blob:` local. URL publica de midia seria prontuario acessivel por
  link compartilhado — e link vaza pelo proprio WhatsApp.
- **Fila separada da ingestao.** Baixar um video de 16 MB dentro do worker do
  webhook seguraria a fila que precisa estar livre para a proxima mensagem, e a
  Meta reenvia o que demora a responder.
- **Lista de tipos fechada** (`MIDIA_TAMANHO_MAXIMO_MB`, 25 MB por padrao):
  aceitar qualquer coisa que chegue transformaria o painel em hospedagem de
  conteudo arbitrario.
- **A anonimizacao da ETP15 apaga os arquivos do disco** antes de limpar as
  colunas — depois nao haveria como encontra-los, e a anonimizacao viraria
  formalidade com a foto do paciente ainda no servidor.

O backup diario leva `midia-<data>.tar.gz` junto do dump, e o teste de
restauracao confere o pacote: banco restaurado sem a midia devolveria conversas
com anexo quebrado.

```bash
docker compose exec api npm run verifica:midia -w @whatsapp-agent/api
```

**O caminho real com a Meta ainda nao foi exercido.** Sem `META_ACCESS_TOKEN` o
download e simulado (um arquivo de texto no lugar do real), do mesmo jeito que o
envio ja era desde a Fase 6. Isso so muda quando o numero da ETP2 existir.

**Envio de midia pelo atendente continua fora**: o atendente responde texto e
template. Entra quando houver numero real para testar.

## Decisoes que este deploy assume

- **Nada e publicado no host alem do Nginx.** Um Postgres exposto na internet e
  a forma mais comum de vazar um banco inteiro.
- **O Nginx sobrescreve o `X-Forwarded-For`** com o IP real vindo do Cloudflare,
  em vez de acrescentar. Se ele acrescentasse, um cliente poderia mandar o
  proprio cabecalho e a API — com `TRUST_PROXY=1` — leria o valor forjado, que e
  exatamente como se escapa do limite por IP do login (Fase 14.5).
- **`TRUST_PROXY=1` e definido pelo compose, nao pelo `.env`**: quem sabe quantos
  proxies existem na frente da API e o arquivo que os declara.
- **O codigo vai dentro da imagem**, sem volume de fonte: o container que sobe e
  exatamente o que foi construido.

## O que ainda falta

A Fase 15 esta completa. Duas lacunas conhecidas ficam registradas:

- **copia do backup para fora do servidor** segue manual (secao 8);
- **envio de midia pelo atendente** e o **download real da Meta** dependem do
  numero da ETP2 (secao 12).
