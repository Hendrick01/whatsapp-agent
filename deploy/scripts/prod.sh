#!/usr/bin/env bash
# Atalho para o compose de producao, para ninguem esquecer o --env-file e subir
# a stack com os defaults de desenvolvimento.
#
#   ./deploy/scripts/prod.sh up -d --build
#   ./deploy/scripts/prod.sh logs -f api
#   ./deploy/scripts/prod.sh ps
set -euo pipefail

raiz="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ambiente="${ENV_FILE:-$raiz/.env.production}"

if [[ ! -f "$ambiente" ]]; then
  echo "arquivo de ambiente nao encontrado: $ambiente" >&2
  echo "copie o .env.production.example e preencha antes do primeiro deploy." >&2
  exit 1
fi

# ENV_FILE tambem vai para o compose: e ele que o `env_file:` do servico api le.
export ENV_FILE="$ambiente"

exec docker compose --env-file "$ambiente" -f "$raiz/docker-compose.prod.yml" "$@"
