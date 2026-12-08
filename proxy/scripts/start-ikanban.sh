#!/usr/bin/env bash
# LaunchAgent wrapper: wait for Tailscale to be usable before starting the proxy.
# Without this, the proxy starts during boot while Tailscale is still NeedsLogin,
# fails to bind the Tailscale IP, and silently falls back to loopback only.
set -euo pipefail

TS_BIN="${TAILSCALE_BIN:-/usr/local/bin/tailscale}"
NODE_BIN="${NODE_BIN:-/Users/yipie/.local/bin/node}"
SERVER="${IKANBAN_SERVER:-/Users/yipie/opencode/系统专家/ikanban-proxy/server.mjs}"
WAIT_SECONDS="${IKANBAN_TS_WAIT_SECONDS:-900}"

if [ "${IKANBAN_HTTPS_HOST:-127.0.0.1}" = "auto" ]; then
  deadline=$(( $(date +%s) + WAIT_SECONDS ))
  while :; do
    ip4="$("$TS_BIN" ip -4 2>/dev/null | head -n 1 || true)"
    state="$("$TS_BIN" status --json 2>/dev/null | /usr/bin/python3 -c 'import json,sys; print(json.load(sys.stdin).get("BackendState",""))' 2>/dev/null || true)"
    if [ -n "$ip4" ] && [ "$state" = "Running" ]; then
      break
    fi
    if [ "$(date +%s)" -ge "$deadline" ]; then
      echo "ikanban: Tailscale not ready after ${WAIT_SECONDS}s (ip='${ip4:-}' state='${state:-}'); starting anyway" >&2
      break
    fi
    sleep 5
  done
fi

exec "$NODE_BIN" "$SERVER"
