#!/usr/bin/env bash
# Backup diario do banco (Fase 15 / ETP16).
#
#   ./deploy/scripts/backup.sh                  # producao
#   AMBIENTE=.env.staging PROJETO=whatsapp-agent-staging ./deploy/scripts/backup.sh
#
# Gera dois arquivos por execucao:
#   db-<data>.dump   pg_dump no formato custom (comprimido, restauravel seletivo)
#   db-<data>.meta   data, tamanho, sha256 do dump e a **digital da CRIPTO_CHAVE**
#
# A digital existe porque um banco restaurado com a chave errada e um banco
# ilegivel: os campos sensiveis da ETP15 sao AES-256-GCM, e nao ha como
# recupera-los sem a chave exata. Ela e um sha256 truncado — identifica a chave
# sem guarda-la.
#
# A CRIPTO_CHAVE **nao** entra no backup de proposito: junta-la ao dump anularia
# a criptografia em repouso justamente na copia que sai do servidor. Guarde-a
# em um gerenciador de senhas, fora daqui. Ver deploy/README.md.
set -euo pipefail

raiz="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ambiente="${ENV_FILE:-$raiz/${AMBIENTE:-.env.production}}"
projeto="${PROJETO:-whatsapp-agent-prod}"
destino="${BACKUP_DIR:-/var/backups/whatsapp-agent}"
retencao="${BACKUP_RETENCAO_DIAS:-14}"

if [[ ! -f "$ambiente" ]]; then
  echo "arquivo de ambiente nao encontrado: $ambiente" >&2
  exit 1
fi

# shellcheck disable=SC1090
set -a; source "$ambiente"; set +a

mkdir -p "$destino"
chmod 700 "$destino"

carimbo="$(date +%Y%m%d-%H%M%S)"
arquivo="$destino/db-$carimbo.dump"
meta="$destino/db-$carimbo.meta"

container="$(docker compose --project-name "$projeto" -f "$raiz/docker-compose.prod.yml" ps -q postgres 2>/dev/null || true)"

if [[ -z "$container" ]]; then
  echo "postgres do projeto '$projeto' nao esta de pe" >&2
  exit 1
fi

# -Fc: formato custom. Permite restaurar tabela por tabela e ja vem comprimido.
docker exec -i "$container" \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --no-owner --no-privileges \
  > "$arquivo"

chmod 600 "$arquivo"

soma="$(sha256sum "$arquivo" | cut -d' ' -f1)"
tamanho="$(stat -c %s "$arquivo")"
digital="$(printf '%s' "${CRIPTO_CHAVE:-}" | sha256sum | cut -c1-12)"

cat > "$meta" <<META
{
  "arquivo": "$(basename "$arquivo")",
  "criadoEm": "$(date -Iseconds)",
  "projeto": "$projeto",
  "banco": "$POSTGRES_DB",
  "tamanhoBytes": $tamanho,
  "sha256": "$soma",
  "digitalDaChave": "$digital"
}
META
chmod 600 "$meta"

# Dump minusculo e o sintoma de pg_dump interrompido. 50 KB ja e menor que um
# banco so com o seed.
if (( tamanho < 51200 )); then
  echo "AVISO: o dump tem apenas $tamanho bytes — confira antes de confiar nele" >&2
fi

# Retencao: apaga dump e meta juntos, para nao sobrar meta orfao.
find "$destino" -name 'db-*.dump' -mtime "+$retencao" -print -delete
find "$destino" -name 'db-*.meta' -mtime "+$retencao" -delete

echo "backup: $arquivo ($((tamanho / 1024)) KB, sha256 ${soma:0:12}…, chave $digital)"
