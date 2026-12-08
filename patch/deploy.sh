#!/usr/bin/env bash
set -euo pipefail

DIST="${1:-/tmp/ikanban-build/packages/web/dist}"
ROOT="${IKANBAN_STATIC_ROOT:-$HOME/.local/share/ikanban/dist}"
URL="${IKANBAN_URL:-https://macbook-pro.taild5adee.ts.net:8443/ikanban/}"

if [ ! -f "$DIST/index.html" ]; then
  echo "没有找到构建产物：$DIST/index.html" >&2
  exit 1
fi

rm -rf "$ROOT/ikanban.new"
mkdir -p "$ROOT/ikanban.new"
rsync -a --exclude='*.map' "$DIST/" "$ROOT/ikanban.new/"

if [ -d "$ROOT/ikanban" ]; then
  BACKUP="$ROOT/ikanban.bak-$(date +%Y%m%d-%H%M%S)"
  mv "$ROOT/ikanban" "$BACKUP"
  echo "已备份旧版本：$BACKUP"
fi

mv "$ROOT/ikanban.new" "$ROOT/ikanban"
echo "已切换静态目录"

curl -fsS -o /dev/null "$URL"
curl -fsS -o /dev/null "${URL}ikanban-enhancements.js"
curl -fsS -o /dev/null "${URL}ikanban-enhancements.css"
echo "部署完成：$URL"
