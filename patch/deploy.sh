#!/usr/bin/env bash
set -euo pipefail

DIST="${1:-/tmp/ikanban-build/packages/web/dist}"
ROOT="${IKANBAN_STATIC_ROOT:-$HOME/.local/share/ikanban/dist}"
URL="${IKANBAN_URL:-http://127.0.0.1:8082/ikanban/}"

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

if curl -fsS -o /dev/null --connect-timeout 2 --max-time 3 "$URL" 2>/dev/null; then
  curl -fsS -o /dev/null "${URL}ikanban-enhancements.js"
  curl -fsS -o /dev/null "${URL}ikanban-enhancements.css"
  echo "HTTP 校验通过（三连 200）：$URL"
  echo "部署完成：$URL"
else
  echo "代理未在运行（$URL 不可达），跳过 HTTP 校验。"
  for f in index.html ikanban-enhancements.js ikanban-enhancements.css; do
    [ -f "$ROOT/ikanban/$f" ] || { echo "部署文件缺失：$ROOT/ikanban/$f" >&2; exit 1; }
  done
  echo "本地部署文件校验通过：$ROOT/ikanban/{index.html,ikanban-enhancements.js,ikanban-enhancements.css}"
  echo "HTTP 校验将在代理启动后进行（快速开始第④步）；届时可按 docs/deployment.md「验证清单」手动三连 curl。"
  echo "部署完成：$ROOT/ikanban"
fi
