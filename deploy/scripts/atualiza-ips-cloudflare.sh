#!/usr/bin/env bash
# Regenera as faixas do Cloudflare usadas pelo Nginx.
#
# Rode antes de um deploy e confira o `git diff`: faixa nova que nao entrar aqui
# faz o Nginx tratar visitantes reais como se fossem o proxy — e, se o
# `somente-cloudflare.conf` estiver ligado, recusa-los.
#
# Reescreve os dois arquivos por inteiro de proposito: emendar lista no meio de
# arquivo existente e como se erra em silencio.
set -euo pipefail

raiz="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
incluir="$raiz/deploy/nginx/incluir"

faixas="$(curl -fsS https://www.cloudflare.com/ips-v4; echo; curl -fsS https://www.cloudflare.com/ips-v6)"
faixas="$(echo "$faixas" | grep -E '^[0-9a-fA-F:.]+/[0-9]+$')"

if [[ -z "$faixas" ]]; then
  echo "nao foi possivel baixar as faixas do Cloudflare" >&2
  exit 1
fi

{
  cat <<'CABECALHO'
# Faixas do Cloudflare, para o Nginx enxergar o IP do visitante em vez do IP do
# proxy. Sem isto, `$remote_addr` seria sempre um endereco do Cloudflare — e o
# limite por IP do login (Fase 14.5) passaria a contar o mundo inteiro junto.
#
# Gerado por deploy/scripts/atualiza-ips-cloudflare.sh. As faixas mudam raramente,
# mas mudam: rode o script quando um deploy for feito e confira o diff.

CABECALHO
  while read -r faixa; do
    echo "set_real_ip_from ${faixa};"
  done <<< "$faixas"
  cat <<'RODAPE'

# O Cloudflare poe o IP do visitante neste cabecalho. So e aceito das faixas
# acima; de qualquer outra origem o cabecalho e ignorado.
real_ip_header CF-Connecting-IP;
RODAPE
} > "$incluir/cloudflare-real-ip.conf"

{
  cat <<'CABECALHO'
# Recusa quem chega direto no IP do servidor, sem passar pelo Cloudflare.
#
# Fecha o buraco classico de quem poe WAF na frente: descobrir o IP de origem e
# falar com ele direto contorna o Cloudflare inteiro. Nao vem ligado porque um
# erro aqui tranca a clinica para fora.
#
# Para ligar, no servidor:
#   cp deploy/nginx/incluir/somente-cloudflare.conf.exemplo \
#      deploy/nginx/incluir/somente-cloudflare.conf
# e acrescente, dentro do bloco `server` de 443 em painel.conf.template:
#   include /etc/nginx/incluir/somente-cloudflare.conf;

CABECALHO
  while read -r faixa; do
    echo "allow ${faixa};"
  done <<< "$faixas"
  echo "deny all;"
} > "$incluir/somente-cloudflare.conf.exemplo"

echo "faixas atualizadas ($(wc -l <<< "$faixas") entradas); confira o git diff antes de subir."
