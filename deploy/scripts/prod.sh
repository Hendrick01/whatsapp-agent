#!/usr/bin/env bash
# Atalho para o compose de producao, para ninguem esquecer o --env-file e subir
# a stack com os defaults de desenvolvimento.
#
#   ./deploy/scripts/prod.sh up -d --build
#   ./deploy/scripts/prod.sh logs -f api
#   ./deploy/scripts/prod.sh ps
AMBIENTE=".env.production"
PROJETO="whatsapp-agent-prod"
source "$(dirname "${BASH_SOURCE[0]}")/_compose.sh"
