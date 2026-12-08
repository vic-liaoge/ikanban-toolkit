#!/usr/bin/env bash
set -euo pipefail

tls_dir="${IKANBAN_TLS_DIR:-$HOME/.local/share/ikanban/tls}"
cert="$tls_dir/current.crt"
key="$tls_dir/current.key"
openssl_bin="${OPENSSL_BIN:-/usr/local/bin/openssl}"
tailscale_bin="${TAILSCALE_BIN:-/usr/local/bin/tailscale}"

host="${IKANBAN_HOSTNAME:-}"
if [ -z "$host" ]; then
  host="$("$tailscale_bin" status --json 2>/dev/null \
    | /usr/bin/python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))' \
    2>/dev/null || true)"
fi
if [ -z "$host" ]; then
  echo "cannot determine Tailscale DNS name" >&2
  exit 1
fi

mkdir -p "$tls_dir"
chmod 700 "$tls_dir"

if [ -f "$cert" ] \
  && "$openssl_bin" x509 -checkend 2592000 -noout -in "$cert" >/dev/null 2>&1 \
  && "$openssl_bin" x509 -in "$cert" -noout -ext subjectAltName 2>/dev/null | grep -Fq "DNS:$host"; then
  echo "certificate is valid for at least 30 days and matches $host"
  exit 0
fi

"$tailscale_bin" cert --cert-file "$cert" --key-file "$key" "$host"
chmod 600 "$cert" "$key"
/bin/launchctl kickstart -k "gui/$(id -u)/local.ikanban-web"
