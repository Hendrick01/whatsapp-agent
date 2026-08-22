#!/usr/bin/env bash
# Mesmo compose da producao, outro ambiente e outro projeto.
#
#   ./deploy/scripts/staging.sh up -d --build
#   ./deploy/scripts/staging.sh logs -f api
#
# O nome do projeto e o que separa as duas stacks no mesmo servidor: containers,
# rede e **volumes** ganham o prefixo, entao staging tem banco e Redis proprios
# e nao ha caminho pelo qual ele escreva no dado da clinica.
AMBIENTE=".env.staging"
PROJETO="whatsapp-agent-staging"
source "$(dirname "${BASH_SOURCE[0]}")/_compose.sh"
