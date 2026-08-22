#!/usr/bin/env bash
# Restauracao de verdade: joga um backup POR CIMA do banco em uso.
#
#   ./deploy/scripts/restaura.sh /var/backups/whatsapp-agent/db-20260822-030000.dump
#
# Isto apaga o banco atual. Antes de rodar, prefira sempre o
# `testa-restauracao.sh`, que confere o mesmo arquivo sem tocar em nada.
#
# O que ele faz, nesta ordem:
#   1. confere sha256 e digital da chave contra o .meta;
#   2. **tira um dump do estado atual** — restaurar por engano nao pode ser um
#      caminho sem volta;
#   3. para a API, para ninguem escrever no meio da restauracao;
#   4. recria o banco e restaura;
#   5. sobe a API de novo.
set -euo pipefail

raiz="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ambiente="${ENV_FILE:-$raiz/${AMBIENTE:-.env.production}}"
projeto="${PROJETO:-whatsapp-agent-prod}"
dump="${1:-}"

if [[ -z "$dump" || ! -f "$dump" ]]; then
  echo "uso: $0 <arquivo.dump>" >&2
  exit 1
fi

# shellcheck disable=SC1090
set -a; source "$ambiente"; set +a

compose() {
  docker compose --env-file "$ambiente" --project-name "$projeto" \
    -f "$raiz/docker-compose.prod.yml" "$@"
}

meta="${dump%.dump}.meta"
if [[ -f "$meta" ]]; then
  esperado="$(grep -o '"sha256": *"[^"]*"' "$meta" | cut -d'"' -f4)"
  atual="$(sha256sum "$dump" | cut -d' ' -f1)"
  [[ "$esperado" == "$atual" ]] || { echo "sha256 nao confere: arquivo corrompido" >&2; exit 1; }

  digital_meta="$(grep -o '"digitalDaChave": *"[^"]*"' "$meta" | cut -d'"' -f4)"
  digital_atual="$(printf '%s' "${CRIPTO_CHAVE:-}" | sha256sum | cut -c1-12)"
  if [[ "$digital_meta" != "$digital_atual" ]]; then
    echo "AVISO: a CRIPTO_CHAVE atual ($digital_atual) nao e a do backup ($digital_meta)." >&2
    echo "Os campos sensiveis ficarao ilegiveis. Restaure a chave certa antes." >&2
  fi
fi

echo
echo "Isto vai APAGAR o banco '$POSTGRES_DB' do projeto '$projeto' e por o backup no lugar."
echo "Arquivo: $dump"
read -r -p "Digite o nome do projeto para confirmar: " confirmacao
[[ "$confirmacao" == "$projeto" ]] || { echo "cancelado."; exit 1; }

container="$(compose ps -q postgres)"
[[ -n "$container" ]] || { echo "postgres nao esta de pe" >&2; exit 1; }

seguranca="${dump%.dump}-antes-da-restauracao-$(date +%Y%m%d-%H%M%S).dump"
echo "guardando o estado atual em $seguranca"
docker exec -i "$container" \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --no-owner --no-privileges \
  > "$seguranca"
chmod 600 "$seguranca"

echo "parando a API"
compose stop api >/dev/null

echo "recriando o banco"
docker exec -i "$container" psql -U "$POSTGRES_USER" -d postgres \
  -c "DROP DATABASE IF EXISTS \"$POSTGRES_DB\" WITH (FORCE);" \
  -c "CREATE DATABASE \"$POSTGRES_DB\" OWNER \"$POSTGRES_USER\";" >/dev/null

echo "restaurando"
docker exec -i "$container" \
  pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --exit-on-error < "$dump"

# Midia (Fase 15): restaurar so o banco devolveria conversas com anexo quebrado.
meta_midia="$(grep -o '"midiaArquivo": *"[^"]*"' "${meta:-/dev/null}" 2>/dev/null | cut -d'"' -f4 || true)"

if [[ -n "$meta_midia" && -f "$(dirname "$dump")/$meta_midia" ]]; then
  echo "restaurando a midia"
  volume="${projeto}_midia"
  docker volume create "$volume" >/dev/null
  # `--strip 1` nao entra aqui: o tar foi criado com `-C /midia .`, entao os
  # caminhos ja sao relativos a raiz do volume.
  docker run --rm -i -v "$volume":/midia alpine \
    tar xzf - -C /midia < "$(dirname "$dump")/$meta_midia"
fi

echo "subindo a API"
compose up -d api >/dev/null

echo
echo "restaurado. Confira: curl -fsS https://\$SERVER_NAME/api/health"
echo "O estado anterior ficou em $seguranca — apague so depois de conferir."
