# Corpo comum de prod.sh e staging.sh. Nao e executavel de proposito: quem
# chama define AMBIENTE (caminho do arquivo .env) e PROJETO (nome do projeto
# compose, que e o que mantem os volumes de producao e de staging separados no
# mesmo servidor).
set -euo pipefail

raiz="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ambiente="${ENV_FILE:-$raiz/$AMBIENTE}"

if [[ ! -f "$ambiente" ]]; then
  echo "arquivo de ambiente nao encontrado: $ambiente" >&2
  echo "copie o $AMBIENTE.example e preencha antes do primeiro deploy." >&2
  exit 1
fi

# ENV_FILE tambem vai para o compose: e ele que o `env_file:` do servico api le.
export ENV_FILE="$ambiente"

exec docker compose \
  --env-file "$ambiente" \
  --project-name "$PROJETO" \
  -f "$raiz/docker-compose.prod.yml" \
  "$@"
