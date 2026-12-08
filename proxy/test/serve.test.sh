#!/usr/bin/env bash
set -euo pipefail

host="$1"
curl -fsSL "https://${host}:8443/ikanban/" | grep -q iKanban
curl -fsSI "https://${host}:8443/ikanban/" | grep -qi '^HTTP/.* 200'
