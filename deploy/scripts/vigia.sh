#!/usr/bin/env bash
# Vigia local (Fase 15 / ETP16): olha o que um monitor externo nao ve.
#
#   ./deploy/scripts/vigia.sh
#
# Um alerta de uptime de fora responde "o site esta no ar?". Ele nao responde as
# perguntas que matam uma instalacao pequena em silencio: o disco encheu, o
# backup parou de rodar ha cinco dias, um container esta reiniciando em laco
# enquanto o Nginx continua servindo o painel. Este script olha essas.
#
# Manda o alerta para ALERTA_WEBHOOK_URL (Slack, Discord, Mattermost, Telegram
# via proxy...). Sem a variavel, so escreve no log — e ai o cron e quem avisa.
#
# Nao repete o mesmo alerta a cada rodada: guarda o ultimo em um arquivo de
# estado e so repete depois de ALERTA_INTERVALO_MINUTOS (padrao 60). Alerta que
# chega de 5 em 5 minutos vira alerta que ninguem le.
set -euo pipefail

raiz="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ambiente="${ENV_FILE:-$raiz/${AMBIENTE:-.env.production}}"
projeto="${PROJETO:-whatsapp-agent-prod}"
backups="${BACKUP_DIR:-/var/backups/whatsapp-agent}"
estado="${VIGIA_ESTADO:-/var/tmp/whatsapp-agent-vigia}"
intervalo="${ALERTA_INTERVALO_MINUTOS:-60}"
disco_max="${DISCO_MAXIMO_PORCENTO:-85}"
backup_max_horas="${BACKUP_MAXIMO_HORAS:-36}"

# shellcheck disable=SC1090
set -a; source "$ambiente"; set +a

problemas=()
anotar() { problemas+=("$1"); }

compose() {
  docker compose --env-file "$ambiente" --project-name "$projeto" \
    -f "$raiz/docker-compose.prod.yml" "$@"
}

# --- containers -------------------------------------------------------------
# `restarting` e o estado que engana: o painel pode continuar de pe enquanto a
# API cai e sobe sem parar.
#
# `ps -a`, e nao `ps`: sem o -a o compose lista so o que esta rodando, e um
# container morto simplesmente some da lista em vez de aparecer como problema.
vistos=""
while read -r nome estado_container; do
  [[ -z "$nome" ]] && continue
  vistos="$vistos $nome"
  case "$estado_container" in
    running) ;;
    # `migrate` termina e fica `exited` — e o desenho dele, nao uma falha.
    exited) [[ "$nome" == "migrate" ]] || anotar "container $nome esta 'exited'" ;;
    *) anotar "container $nome esta '$estado_container'" ;;
  esac
done < <(compose ps -a --format '{{.Service}} {{.State}}' 2>/dev/null || true)

for esperado in postgres redis api web; do
  grep -qw "$esperado" <<< "$vistos" || anotar "o container $esperado nao existe"
done

# --- saude da aplicacao -----------------------------------------------------
saude="$(curl -fsS "http://localhost:${HTTP_PORT:-80}/healthz" 2>/dev/null || echo '')"
[[ "$saude" == "ok" ]] || anotar "o Nginx nao respondeu em /healthz"

detalhe="$(compose exec -T api curl -fsS http://localhost:3000/api/health 2>/dev/null || echo '')"
if [[ -z "$detalhe" ]]; then
  anotar "a API nao respondeu ao healthcheck"
elif ! grep -q '"status":"up"' <<< "$detalhe"; then
  # Diz qual dependencia caiu, e nao so que "algo" caiu.
  caidas="$(grep -o '"[a-zA-Z]*":{"status":"down"' <<< "$detalhe" | cut -d'"' -f2 | tr '\n' ' ')"
  anotar "a API respondeu, mas com dependencia fora: ${caidas:-desconhecida}"
fi

# --- disco ------------------------------------------------------------------
uso="$(df --output=pcent "$raiz" | tail -1 | tr -dc '0-9')"
(( uso < disco_max )) || anotar "disco em ${uso}% (limite ${disco_max}%)"

# --- frescor do backup ------------------------------------------------------
# O backup que falha em silencio so aparece no dia em que for preciso.
ultimo="$(ls -1t "$backups"/db-*.dump 2>/dev/null | head -1 || true)"
if [[ -z "$ultimo" ]]; then
  anotar "nenhum backup encontrado em $backups"
else
  idade_horas=$(( ( $(date +%s) - $(stat -c %Y "$ultimo") ) / 3600 ))
  (( idade_horas <= backup_max_horas )) \
    || anotar "o backup mais recente tem ${idade_horas}h (limite ${backup_max_horas}h)"
fi

# --- frescor da copia de fora ------------------------------------------------
# So checa quando o off-site esta configurado: quem ainda nao escolheu onde
# guardar nao precisa de um alerta por rodada dizendo isso.
if [[ -n "${BACKUP_OFFSITE_DESTINO:-}" ]]; then
  marcador="$backups/.ultimo-envio"
  limite_offsite="${BACKUP_OFFSITE_MAXIMO_HORAS:-48}"

  if [[ ! -f "$marcador" ]]; then
    anotar "o backup nunca foi enviado para fora do servidor"
  else
    idade_offsite=$(( ( $(date +%s) - $(stat -c %Y "$marcador") ) / 3600 ))
    (( idade_offsite <= limite_offsite )) \
      || anotar "a copia de fora tem ${idade_offsite}h (limite ${limite_offsite}h)"
  fi
fi

# --- resultado --------------------------------------------------------------
if (( ${#problemas[@]} == 0 )); then
  rm -f "$estado"
  echo "$(date -Iseconds) tudo certo"
  exit 0
fi

mensagem="[$projeto] $(printf '%s; ' "${problemas[@]}")"
echo "$(date -Iseconds) $mensagem" >&2

digital="$(printf '%s' "$mensagem" | sha256sum | cut -c1-16)"
agora="$(date +%s)"

if [[ -f "$estado" ]]; then
  read -r digital_antiga quando_antigo < "$estado" || true
  if [[ "$digital" == "${digital_antiga:-}" ]] \
     && (( agora - ${quando_antigo:-0} < intervalo * 60 )); then
    exit 1   # mesmo problema, ainda dentro da janela: nao repete o alerta
  fi
fi

echo "$digital $agora" > "$estado"

if [[ -n "${ALERTA_WEBHOOK_URL:-}" ]]; then
  # `text` e `content` no mesmo corpo: o Slack le o primeiro, o Discord o
  # segundo, e assim o script serve aos dois sem configuracao extra.
  corpo="$(printf '{"text":%s,"content":%s}' \
    "$(printf '%s' "$mensagem" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))')" \
    "$(printf '%s' "$mensagem" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))')")"
  curl -fsS -X POST -H 'Content-Type: application/json' -d "$corpo" \
    "$ALERTA_WEBHOOK_URL" >/dev/null || echo "falha ao enviar o alerta" >&2
fi

exit 1
