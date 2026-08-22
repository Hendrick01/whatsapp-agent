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
| `scripts/prod.sh` | Atalho do `docker compose` de producao. |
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
renomeou algo. Nesse caso o caminho e restaurar o backup — ver o backup diario,
que entra na parte 3 da Fase 15.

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

## 7. Endurecimento opcional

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

## O que ainda falta da Fase 15

Staging no mesmo servidor, backup diario com teste de restauracao, CI/CD,
armazenamento de midia e monitoramento. Ate o backup existir, **este deploy nao
esta pronto para dado de paciente de verdade**.
