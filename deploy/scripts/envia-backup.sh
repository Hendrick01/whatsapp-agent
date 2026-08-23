#!/usr/bin/env bash
# Copia do backup para fora do servidor (Fase 15 / ETP16).
#
#   ./deploy/scripts/envia-backup.sh                    # o backup mais recente
#   ./deploy/scripts/envia-backup.sh db-2026....dump    # um especifico
#
# Chamado automaticamente pelo `backup.sh` no fim, quando `BACKUP_OFFSITE_DESTINO`
# esta configurado. Sem essa variavel o script nao faz nada e sai com 0: quem
# ainda nao escolheu onde guardar nao pode ter o backup diario falhando por isso.
#
# **Por que existe:** o backup mora no mesmo disco que o banco. Incendio, disco
# morto, VPS apagado por engano ou conta suspensa levam os dois juntos, e ai nao
# havia backup nenhum — so a impressao de ter.
#
# **Por que exige remote `crypt`:** o dump leva dado de paciente. Os campos
# livres vao cifrados pela ETP15, mas o **telefone fica em claro** (e a chave do
# webhook e a base do DDD->cidade), e o pacote de midia sao as fotos como o
# paciente mandou. Mandar isso para armazenamento de terceiro sem cifrar troca um
# risco (perder tudo) por outro (vazar tudo). O `rclone crypt` cifra conteudo e
# nomes de arquivo antes de sair da maquina, entao o provedor guarda bytes que
# nao sabe ler.
set -euo pipefail

raiz="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ambiente="${ENV_FILE:-$raiz/${AMBIENTE:-.env.production}}"
origem="${BACKUP_DIR:-/var/backups/whatsapp-agent}"

# shellcheck disable=SC1090
[[ -f "$ambiente" ]] && { set -a; source "$ambiente"; set +a; }

destino="${BACKUP_OFFSITE_DESTINO:-}"
retencao="${BACKUP_OFFSITE_RETENCAO_DIAS:-30}"
marcador="$origem/.ultimo-envio"

if [[ -z "$destino" ]]; then
  echo "off-site nao configurado (BACKUP_OFFSITE_DESTINO vazio): nada enviado"
  exit 0
fi

if ! command -v rclone >/dev/null 2>&1; then
  echo "rclone nao instalado, mas BACKUP_OFFSITE_DESTINO esta configurado." >&2
  echo "Instale com: curl https://rclone.org/install.sh | sudo bash" >&2
  exit 1
fi

# --- a exigencia de criptografia --------------------------------------------
remote="${destino%%:*}"

if [[ "$remote" == "$destino" ]]; then
  echo "BACKUP_OFFSITE_DESTINO precisa ser um caminho de remote do rclone," >&2
  echo "no formato 'nome-do-remote:pasta'. Recebido: $destino" >&2
  exit 1
fi

tipo="$(rclone config show "$remote" 2>/dev/null | grep -E '^type *=' | head -1 | cut -d= -f2 | tr -d ' ')"

if [[ -z "$tipo" ]]; then
  echo "remote '$remote' nao existe no rclone deste usuario ($(whoami))." >&2
  echo "Rode 'rclone config' com o MESMO usuario que executa o cron." >&2
  exit 1
fi

if [[ "$tipo" != "crypt" && "${BACKUP_OFFSITE_SEM_CRIPTO:-false}" != "true" ]]; then
  cat >&2 <<AVISO
O remote '$remote' e do tipo '$tipo', nao 'crypt'.

O backup leva dado de paciente — telefone em claro e as fotos que o paciente
mandou — e isto o enviaria em claro para um terceiro. Configure um remote
'crypt' por cima do seu armazenamento (ver deploy/README.md).

Se a criptografia estiver garantida de outra forma e voce souber o que esta
fazendo, defina BACKUP_OFFSITE_SEM_CRIPTO=true no arquivo de ambiente.
AVISO
  exit 1
fi

# --- o que enviar -----------------------------------------------------------
dump="${1:-$(ls -1t "$origem"/db-*.dump 2>/dev/null | head -1 || true)}"

if [[ -z "$dump" || ! -f "$dump" ]]; then
  echo "nenhum backup encontrado em $origem" >&2
  exit 1
fi

meta="${dump%.dump}.meta"
arquivos=("$dump")
[[ -f "$meta" ]] && arquivos+=("$meta")

# O pacote de midia do mesmo carimbo, quando existe.
if [[ -f "$meta" ]]; then
  nome_midia="$(grep -o '"midiaArquivo": *"[^"]*"' "$meta" | cut -d'"' -f4)"
  [[ -n "$nome_midia" && -f "$origem/$nome_midia" ]] && arquivos+=("$origem/$nome_midia")
fi

echo "enviando ${#arquivos[@]} arquivo(s) para $destino"

for arquivo in "${arquivos[@]}"; do
  rclone copy --no-traverse "$arquivo" "$destino/"
done

# --- conferencia ------------------------------------------------------------
# `copy` que devolve 0 nao prova que o outro lado ficou igual: `check` compara
# tamanho e hash do que subiu. Sem isto, o off-site poderia ser uma pasta com
# arquivos truncados que so falhariam no dia da restauracao.
for arquivo in "${arquivos[@]}"; do
  if ! rclone check "$arquivo" "$destino/" --one-way --size-only >/dev/null 2>&1; then
    echo "AVISO: $(basename "$arquivo") nao confere no destino" >&2
    exit 1
  fi
done

echo "conferido: o que subiu bate com o que esta no disco"

# --- retencao no destino ----------------------------------------------------
# Prazo maior que o local de proposito: o off-site e a copia de desastre, e o
# desastre costuma ser descoberto dias depois.
rclone delete "$destino" --min-age "${retencao}d" --include 'db-*' --include 'midia-*' 2>/dev/null || true

date -Iseconds > "$marcador"
echo "off-site concluido ($(date -Iseconds))"
