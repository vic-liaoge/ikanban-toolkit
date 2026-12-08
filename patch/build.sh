#!/usr/bin/env bash
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="${1:-/tmp/ikanban-build}"
VERSION="v0.6.17"

if ! command -v bun >/dev/null 2>&1; then
  echo "需要 bun：brew install bun 或 https://bun.sh" >&2
  exit 1
fi

if [ ! -d "$SRC/.git" ]; then
  rm -rf "$SRC"
  git clone --depth 1 --branch "$VERSION" https://github.com/isomoes/ikanban.git "$SRC"
fi

git -C "$SRC" checkout -- .
git -C "$SRC" apply "$HERE/ikanban-v0.6.17.patch"
node "$HERE/scripts/inline-core.mjs" \
  "$HERE/public/ikanban-enhancements-core.js" \
  "$HERE/public/ikanban-enhancements.js" \
  "$SRC/packages/web/public/ikanban-enhancements.js"
cp "$HERE"/public/ikanban-enhancements.css "$SRC/packages/web/public/"
# Compatibility shim for stale cached main scripts that still import the core.
cp "$HERE"/public/ikanban-enhancements-core.js "$SRC/packages/web/public/"

# Interpretation overlay sources (directory is created by the overlay task).
mkdir -p "$SRC/packages/web/src/session/interpretation"
cp "$HERE"/src/session/interpretation/* "$SRC/packages/web/src/session/interpretation/" 2>/dev/null || true

cd "$SRC"
bun install --frozen-lockfile
bun run build:web

echo "构建完成：$SRC/packages/web/dist"
