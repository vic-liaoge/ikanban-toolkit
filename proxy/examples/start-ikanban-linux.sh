#!/usr/bin/env bash
# iKanban 反代 Linux 启动骨架。
#
# 用法：设置 IKANBAN_* 环境变量后运行本脚本；典型场景由 systemd unit
# （见同目录 ikanban-proxy.service）注入环境变量，ExecStart 也可直接写
# `node server.mjs`，本脚本仅提供一个不依赖 systemd 的最小入口。
#
# 与 macOS launchd 版 proxy/scripts/start-ikanban.sh 的差异：
# Tailscale 就绪等待逻辑是 macOS launchd 版才有的（launchd 开机自启可能早于
# Tailscale 登录完成）。Linux 下如绑定 Tailscale IP，请在 unit 中用
# After=/Wants= tailscaled 或自行预检，本脚本不做等待。
set -euo pipefail

NODE_BIN="${NODE_BIN:-node}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SERVER="${IKANBAN_SERVER:-${SCRIPT_DIR}/../server.mjs}"

exec "$NODE_BIN" "$SERVER"
