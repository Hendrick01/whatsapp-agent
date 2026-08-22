#!/usr/bin/env bash
# Instala o backup diario e o teste semanal de restauracao no cron do servidor.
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
echo "O cron avisa por e-mail se algum dos dois sair com erro — so se o servidor"
echo "tiver MTA. Sem MTA, o log e o unico lugar onde a falha aparece: a parte 6"
echo "da Fase 15 (monitoramento) fecha esse buraco."
