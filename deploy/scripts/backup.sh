#!/usr/bin/env bash
# Backup diario do banco (Fase 15 / ETP16).
#
#   ./deploy/scripts/backup.sh                  # producao
#   AMBIENTE=.env.staging PROJETO=whatsapp-agent-staging ./deploy/scripts/backup.sh
#
# Gera por execucao:
#   db-<data>.dump      pg_dump no formato custom (comprimido, restauravel seletivo)
#   db-<data>.meta      data, tamanho, sha256 do dump e a **digital da CRIPTO_CHAVE**
#   midia-<data>.tar.gz os arquivos que o paciente mandou (Fase 15)
#
# A midia vai junto porque restaurar o banco sem ela devolveria conversas com
# anexo quebrado: as duas metades so servem juntas.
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

# --- midia (Fase 15) --------------------------------------------------------
volume="${projeto}_midia"
midia_arquivo=""
midia_soma=""
midia_tamanho=0

if docker volume inspect "$volume" >/dev/null 2>&1; then
  midia_arquivo="$destino/midia-$carimbo.tar.gz"
  # Container descartavel so para ler o volume: a pasta nao existe no host.
  docker run --rm -v "$volume":/midia:ro alpine \
    tar czf - -C /midia . > "$midia_arquivo"
  chmod 600 "$midia_arquivo"
  midia_soma="$(sha256sum "$midia_arquivo" | cut -d' ' -f1)"
  midia_tamanho="$(stat -c %s "$midia_arquivo")"
fi

cat > "$meta" <<META
{
  "arquivo": "$(basename "$arquivo")",
  "criadoEm": "$(date -Iseconds)",
  "projeto": "$projeto",
  "banco": "$POSTGRES_DB",
  "tamanhoBytes": $tamanho,
  "sha256": "$soma",
  "digitalDaChave": "$digital",
  "midiaArquivo": "$(basename "${midia_arquivo:-}")",
  "midiaTamanhoBytes": $midia_tamanho,
  "midiaSha256": "$midia_soma"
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
find "$destino" -name 'midia-*.tar.gz' -mtime "+$retencao" -delete

echo "backup: $arquivo ($((tamanho / 1024)) KB, sha256 ${soma:0:12}…, chave $digital)"
if [[ -n "$midia_arquivo" ]]; then
  echo "midia:  $midia_arquivo ($((midia_tamanho / 1024)) KB)"
fi

# --- copia para fora do servidor -------------------------------------------
# O backup mora no mesmo disco que o banco: incendio, disco morto ou VPS
# apagado levam os dois. Sem BACKUP_OFFSITE_DESTINO o envio e um no-op.
BACKUP_DIR="$destino" "$raiz/deploy/scripts/envia-backup.sh" "$arquivo"
