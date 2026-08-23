#!/usr/bin/env bash
# Teste de restauracao (Fase 15 / ETP16).
#
#   ./deploy/scripts/testa-restauracao.sh              # usa o backup mais recente
#   ./deploy/scripts/testa-restauracao.sh /caminho/db-20260822-030000.dump
#   ./deploy/scripts/testa-restauracao.sh --offsite    # baixa a copia de fora e testa ela
#
# A ETP16 pede isto com todas as letras: "backup que nunca foi restaurado nao e
# backup confiavel". O teste roda em um **Postgres descartavel**, criado e
# destruido aqui — nunca na producao e nunca no staging. Restaurar producao
# dentro do staging copiaria prontuario para um ambiente com menos protecao, que
# e o contrario do que a ETP15 pede.
#
# Ordem do que se confere, do mais burro ao mais util:
#   1. o sha256 bate com o .meta        (o arquivo nao apodreceu no disco)
#   2. a digital da chave bate           (a chave em maos abre este backup)
#   3. o pg_restore termina
#   4. o banco restaurado passa no `verifica:restauracao`
set -euo pipefail

raiz="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ambiente="${ENV_FILE:-$raiz/${AMBIENTE:-.env.production}}"
projeto="${PROJETO:-whatsapp-agent-prod}"
origem="${BACKUP_DIR:-/var/backups/whatsapp-agent}"

# shellcheck disable=SC1090
set -a; source "$ambiente"; set +a

# --- de onde vem o arquivo --------------------------------------------------
# `--offsite` e a diferenca entre "temos copia fora do servidor" e "sabemos que
# a copia de fora restaura". No dia do desastre e ela que existe, e um backup
# que nunca foi baixado de volta e uma suposicao, nao um backup.
baixado=""

if [[ "${1:-}" == "--offsite" ]]; then
  destino_remoto="${BACKUP_OFFSITE_DESTINO:-}"

  if [[ -z "$destino_remoto" ]]; then
    echo "BACKUP_OFFSITE_DESTINO nao configurado: nao ha copia de fora para testar" >&2
    exit 1
  fi

  baixado="$(mktemp -d)"
  echo "baixando a copia mais recente de $destino_remoto"
  # `--include` nos dois: o .meta e o pacote de midia vem junto, senao a
  # conferencia de integridade nao teria com o que comparar.
  ultimo="$(rclone lsf "$destino_remoto" --include 'db-*.dump' | sort | tail -1)"

  if [[ -z "$ultimo" ]]; then
    echo "nenhum backup encontrado em $destino_remoto" >&2
    exit 1
  fi

  carimbo_remoto="${ultimo#db-}"
  carimbo_remoto="${carimbo_remoto%.dump}"
  rclone copy "$destino_remoto" "$baixado" --include "*${carimbo_remoto}*"
  origem="$baixado"
  set --   # o resto do script escolhe o mais recente da pasta baixada
fi

dump="${1:-$(ls -1t "$origem"/db-*.dump 2>/dev/null | head -1 || true)}"

if [[ -z "$dump" || ! -f "$dump" ]]; then
  echo "nenhum backup encontrado em $origem" >&2
  exit 1
fi

meta="${dump%.dump}.meta"
carimbo="$(date +%s)"
container="restauracao-teste-$carimbo"
rede="restauracao-teste-$carimbo"
senha="teste-$carimbo"
imagem="${projeto}-migrate"

falhas=0
ok() { echo "  ok   $1"; }
falha() { falhas=$((falhas + 1)); echo "  FALHA $1" >&2; }

limpar() {
  docker rm -f "$container" >/dev/null 2>&1 || true
  docker network rm "$rede" >/dev/null 2>&1 || true

  # A copia baixada do off-site tem dado de paciente: nao fica no /tmp.
  #
  # `if`, e nao `[[ ... ]] && rm`: este e o ultimo comando de um trap de EXIT, e
  # o status dele vira o status de saida do script. Com a forma curta, toda
  # execucao SEM --offsite terminava em 1 mesmo tendo passado — foi assim que o
  # CI quebrou.
  if [[ -n "$baixado" ]]; then
    rm -rf "$baixado"
  fi
}
# O banco descartavel morre mesmo se o teste explodir no meio.
trap limpar EXIT

echo "testando: $dump"
echo
echo "integridade do arquivo:"

if [[ -f "$meta" ]]; then
  esperado="$(grep -o '"sha256": *"[^"]*"' "$meta" | cut -d'"' -f4)"
  atual="$(sha256sum "$dump" | cut -d' ' -f1)"
  [[ "$esperado" == "$atual" ]] \
    && ok "sha256 confere com o .meta" \
    || falha "sha256 NAO confere: o arquivo mudou desde o backup"

  digital_meta="$(grep -o '"digitalDaChave": *"[^"]*"' "$meta" | cut -d'"' -f4)"
  digital_atual="$(printf '%s' "${CRIPTO_CHAVE:-}" | sha256sum | cut -c1-12)"
  [[ "$digital_meta" == "$digital_atual" ]] \
    && ok "a CRIPTO_CHAVE atual e a mesma de quando o backup foi feito" \
    || falha "chave diferente da do backup (backup $digital_meta, atual $digital_atual)"

  # Midia (Fase 15): banco restaurado sem ela devolve conversa com anexo quebrado.
  midia_nome="$(grep -o '"midiaArquivo": *"[^"]*"' "$meta" | cut -d'"' -f4)"
  midia_soma="$(grep -o '"midiaSha256": *"[^"]*"' "$meta" | cut -d'"' -f4)"

  if [[ -n "$midia_nome" ]]; then
    midia_caminho="$(dirname "$dump")/$midia_nome"

    if [[ ! -f "$midia_caminho" ]]; then
      falha "o pacote de midia $midia_nome sumiu"
    elif [[ "$(sha256sum "$midia_caminho" | cut -d' ' -f1)" != "$midia_soma" ]]; then
      falha "sha256 do pacote de midia NAO confere"
    elif ! tar tzf "$midia_caminho" >/dev/null 2>&1; then
      falha "o pacote de midia esta corrompido (tar nao abre)"
    else
      ok "pacote de midia integro ($(tar tzf "$midia_caminho" | grep -c . ) entradas)"
    fi
  else
    echo "  --   backup sem midia (nenhum arquivo recebido ainda?)"
  fi
else
  echo "  --   sem .meta ao lado do dump: integridade e chave nao conferidas"
fi

if ! docker image inspect "$imagem" >/dev/null 2>&1; then
  echo "imagem '$imagem' nao existe; rode o deploy uma vez para construi-la" >&2
  exit 1
fi

echo
echo "restauracao em banco descartavel:"

docker network create "$rede" >/dev/null
docker run -d --name "$container" --network "$rede" \
  -e POSTGRES_USER=teste -e POSTGRES_PASSWORD="$senha" -e POSTGRES_DB=teste \
  postgres:16-alpine >/dev/null

# Consulta de verdade, e nao `pg_isready`: durante o initdb a imagem do Postgres
# sobe um servidor temporario **so no socket Unix**, e o pg_isready responde por
# ele antes de o banco existir. O sintoma e um `pg_restore` que falha com
# 'database "teste" does not exist' de forma intermitente.
pronto=0
for _ in $(seq 1 60); do
  if docker exec "$container" psql -U teste -d teste -c 'select 1' >/dev/null 2>&1; then
    pronto=1
    break
  fi
  sleep 1
done

if (( pronto == 0 )); then
  falha "o Postgres descartavel nao ficou pronto"
  exit 1
fi

# --no-owner: o dump vem com o dono da producao, que nao existe aqui.
if docker exec -i "$container" pg_restore -U teste -d teste --no-owner --exit-on-error < "$dump" >/dev/null 2>/tmp/pg_restore.err; then
  ok "pg_restore terminou sem erro"
else
  falha "pg_restore falhou: $(tail -3 /tmp/pg_restore.err | tr '\n' ' ')"
fi

docker run --rm --network "$rede" \
  -e DATABASE_URL="postgresql://teste:$senha@$container:5432/teste?schema=public" \
  -e CRIPTO_CHAVE="${CRIPTO_CHAVE:-}" \
  "$imagem" npm run verifica:restauracao -w @whatsapp-agent/api \
  || falhas=$((falhas + 1))

echo
if (( falhas > 0 )); then
  echo "$falhas verificacao(oes) falharam. ESTE BACKUP NAO E CONFIAVEL." >&2
  exit 1
fi

echo "Backup testado: restaura, abre com a chave atual e tem conteudo."
