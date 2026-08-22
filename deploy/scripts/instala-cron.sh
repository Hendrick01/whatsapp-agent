#!/usr/bin/env bash
# Instala no cron do servidor: vigia a cada 5 min, backup diario e teste semanal
# de restauracao.
#
#   sudo ./deploy/scripts/instala-cron.sh
#
# Horarios: backup todo dia as 03:00, teste de restauracao aos domingos as 04:00
# (depois do backup do dia, e na madrugada porque ele levanta um Postgres a
# mais). O teste roda semanalmente, e nao mensalmente, porque um backup que so
# se descobre quebrado depois de um mes ja perdeu um mes.
set -euo pipefail

raiz="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
usuario="${SUDO_USER:-$USER}"
arquivo=/etc/cron.d/whatsapp-agent
log=/var/log/whatsapp-agent-backup.log

if [[ $EUID -ne 0 ]]; then
  echo "rode com sudo: sudo $0" >&2
  exit 1
fi

cat > "$arquivo" <<CRON
# Backup e teste de restauracao do agente de WhatsApp (Fase 15 / ETP16).
# Gerado por deploy/scripts/instala-cron.sh — edite ali, nao aqui.
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

*/5 * * * * $usuario  cd $raiz && ./deploy/scripts/vigia.sh >> $log 2>&1
0 3 * * *   $usuario  cd $raiz && ./deploy/scripts/backup.sh >> $log 2>&1
0 4 * * 0   $usuario  cd $raiz && ./deploy/scripts/testa-restauracao.sh >> $log 2>&1
CRON

chmod 644 "$arquivo"
touch "$log"
chown "$usuario" "$log"
chmod 640 "$log"

cat > /etc/logrotate.d/whatsapp-agent <<ROTATE
$log {
    weekly
    rotate 8
    compress
    missingok
    notifempty
    copytruncate
}
ROTATE

echo "instalado em $arquivo (usuario $usuario, log em $log)"
echo
echo "Confira amanha:  tail -20 $log"
echo
echo "O vigia so manda alerta se ALERTA_WEBHOOK_URL estiver no arquivo de"
echo "ambiente. Sem ela, a falha aparece apenas neste log — e log que ninguem le"
echo "nao e monitoramento."
