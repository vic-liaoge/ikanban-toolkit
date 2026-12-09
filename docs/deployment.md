# 部署指南

把 iKanban 增强版部署到自托管环境：构建增强前端 → 部署静态目录 → 启动同源反代。
架构与请求流向见 `docs/architecture.md`。

## 前置条件

| 依赖 | 用途 | 安装 |
|---|---|---|
| OpenCode V2（含 web UI 的 serve） | 后端 API，默认监听 `http://127.0.0.1:4096` | 按 OpenCode 官方文档 |
| [bun](https://bun.sh) | 构建上游前端（`bun install` + `bun run build:web`） | `brew install bun` 或 https://bun.sh |
| Node ≥ 22 | 运行 `proxy/server.mjs`；`node --test` 跑测试 | https://nodejs.org 或包管理器 |
| git | 克隆上游 v0.6.17 源码与本仓库 | 系统自带 / 包管理器 |
| rsync | `deploy.sh` 同步构建产物 | 系统自带 / 包管理器 |
| tailscale（可选） | HTTPS 入口场景：签发 / 续期证书、解析 Tailscale IP | https://tailscale.com |

内网 HTTP 入口（第④步「纯 HTTP」形态）不需要 tailscale。

## 快速开始（四步）

### ① clone 本仓库

```bash
git clone https://github.com/vic-liaoge/ikanban-toolkit.git
cd ikanban-toolkit
```

### ② 构建增强前端

```bash
./patch/build.sh            # 可选参数：上游工作目录，默认 /tmp/ikanban-build
```

脚本会：克隆上游 `isomoes/ikanban` 的 `v0.6.17` 标签（已存在则复用）→ 应用
`patch/ikanban-v0.6.17.patch` → 注入增强 JS/CSS → `bun install --frozen-lockfile`
→ `bun run build:web`。产物在 `<build-dir>/packages/web/dist`。

### ③ 部署静态目录

```bash
./patch/deploy.sh           # 可选参数：dist 目录，默认 /tmp/ikanban-build/packages/web/dist
```

脚本会：把构建产物（排除 `*.map`）同步到 `$IKANBAN_STATIC_ROOT/ikanban.new` →
把旧 `ikanban/` 改名为 `ikanban.bak-<时间戳>` → 原子切换 → HTTP 校验：
代理已在运行时 `curl` 校验站点根、增强 JS、增强 CSS 均 200；代理未运行
（如新装机首次部署，代理在第④步才启动）则跳过 HTTP 校验，改验本地部署
文件是否存在。脚本只替换静态文件，不重启任何服务。

环境变量（同时影响 ②③ 与第④步的默认路径）：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `IKANBAN_STATIC_ROOT` | `$HOME/.local/share/ikanban/dist` | 静态目录的父目录；实际站点位于其下的 `ikanban/`，也是代理的静态根 |
| `IKANBAN_URL` | `http://127.0.0.1:8082/ikanban/` | 部署后用于 HTTP 校验的站点地址；远端部署或另有反代时自行设置 |

### ④ 启动同源反代（按平台二选一）

代理进程需要的环境变量（手动运行与模板里一致）：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `IKANBAN_STATIC_ROOT` | （必填） | 静态站点目录，通常为 `<父目录>/ikanban`（见上表） |
| `IKANBAN_BACKEND` | `http://127.0.0.1:4096` | OpenCode 后端地址 |
| `IKANBAN_PORT` | `8082` | HTTP 监听端口（绑定 `127.0.0.1`） |
| `IKANBAN_HTTPS_PORT` | 未设 = 不启用 HTTPS | 设了就必须同时给 `IKANBAN_TLS_CERT` / `IKANBAN_TLS_KEY`，否则进程启动失败 |
| `IKANBAN_HTTPS_HOST` | `127.0.0.1` | HTTPS 监听地址；`auto` = 自动解析 Tailscale IP |
| `IKANBAN_ACCESS_LOG` | 未设 = 关闭 | 设为 `1` 输出访问日志 |

---

## macOS：launchd（LaunchAgent）

模板在 `proxy/scripts/templates/`，占位符 `%%IKANBAN_HOME%%` 覆盖数据路径与
仓库克隆路径（替换后指向 `<home>/ikanban-toolkit`；仓库克隆在别处请按实际目录调整）。

### 安装（launchd，HTTPS 与纯 HTTP 两种形态）

```bash
cd proxy/scripts
# 1. 替换占位符（BSD sed 语法）
sed -i '' "s|%%IKANBAN_HOME%%|$HOME|g" templates/*.template
# 2. 拷入代理服务 LaunchAgent（证书自动续期服务仅 HTTPS 形态安装，见下）
cp templates/local.ikanban-web.plist ~/Library/LaunchAgents/
#    ┈ 纯 HTTP / 局域网形态：在这里先删掉 local.ikanban-web.plist 的 4 个 HTTPS 键（见下），再执行第 3 步
# 3. 加载代理服务（launchd 不会自建 StandardOutPath 目录，先预建日志目录）
mkdir -p ~/.local/state/ikanban/logs
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.ikanban-web.plist
```

**HTTPS 形态（模板默认值）**：HTTP `8082` + HTTPS `8443`
（`IKANBAN_HTTPS_HOST=auto`）+ Tailscale 证书路径
`~/.local/share/ikanban/tls/current.{crt,key}`，经
`proxy/scripts/start-ikanban.sh` 启动——该包装脚本会先等 Tailscale 就绪再拉起
代理（launchd 开机自启可能早于 Tailscale 登录完成，否则绑不上 Tailscale IP）。
再追加安装证书自动续期服务：

```bash
cp templates/local.ikanban-cert-renew.plist ~/Library/LaunchAgents/
mkdir -p ~/.local/state/ikanban/logs  # 幂等：web 安装已建过，此处兜底
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.ikanban-cert-renew.plist
```

**纯 HTTP / 局域网形态**：在第 2 步之后、第 3 步**之前**，用编辑器打开
`~/Library/LaunchAgents/local.ikanban-web.plist`，删除 `IKANBAN_HTTPS_PORT`、
`IKANBAN_HTTPS_HOST`、`IKANBAN_TLS_CERT`、`IKANBAN_TLS_KEY` 四个键并保存，
然后继续第 3 步 bootstrap。**不要安装 `local.ikanban-cert-renew.plist`**：
它 `RunAtLoad=true`，加载即运行 `renew-cert.sh`，在没有 Tailscale / 证书的机器上
该作业每次都会失败退出。（只要留着 `IKANBAN_HTTPS_PORT` 而证书文件不存在，
代理进程会直接退出，launchd 会反复拉起反复退出。）

已经按模板默认值执行过第 3 步、之后想改成纯 HTTP 的：编辑好 plist 后执行

```bash
launchctl kickstart -k gui/$(id -u)/local.ikanban-web
```

让服务带着新配置重启；也可以先卸载再重新加载：

```bash
launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/local.ikanban-web.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.ikanban-web.plist
```

此时若此前已装过 `local.ikanban-cert-renew.plist`（HTTPS 形态遗留），建议一并卸载——
纯 HTTP 机器上它每次运行都会失败：

```bash
launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/local.ikanban-cert-renew.plist
```

### 证书：签发与每周自动续期

首次签发（或手动续期）——`tailscale cert` 只能签给 Tailscale DNS 名：

```bash
mkdir -p ~/.local/share/ikanban/tls
tailscale cert --cert-file ~/.local/share/ikanban/tls/current.crt \
               --key-file  ~/.local/share/ikanban/tls/current.key \
               "$(tailscale status --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')"
chmod 600 ~/.local/share/ikanban/tls/current.*
```

`local.ikanban-cert-renew.plist`（HTTPS 形态安装，见上；`RunAtLoad=true`，加载时
即首跑一次）每周日 04:00 运行
`proxy/scripts/renew-cert.sh`：证书有效期不足 30 天或域名不匹配时重新签发，
并 `kickstart` 重启 `local.ikanban-web` 使新证书生效。脚本默认调用
`/usr/local/bin/tailscale` 与 `/usr/local/bin/openssl`，路径不同可用
`TAILSCALE_BIN` / `OPENSSL_BIN` / `IKANBAN_HOSTNAME` / `IKANBAN_TLS_DIR`
环境变量覆盖（写在 plist 的 EnvironmentVariables 里）。

纯 HTTP 形态**不安装** renew plist：`renew-cert.sh` 依赖 Tailscale，
没有 Tailscale 的机器上该作业只会失败。

---

## Linux：systemd（user unit）

模板在 `proxy/examples/`：

```bash
# 1. 克隆本仓库（unit 默认指向 /opt/ikanban-toolkit，路径不同请同步改 ExecStart）
sudo git clone https://github.com/vic-liaoge/ikanban-toolkit.git /opt/ikanban-toolkit
# 2. 安装 user unit
mkdir -p ~/.config/systemd/user
cp proxy/examples/ikanban-proxy.service ~/.config/systemd/user/ikanban-proxy.service
# 3. 启动
systemctl --user daemon-reload && systemctl --user enable --now ikanban-proxy
```

unit 默认 `IKANBAN_STATIC_ROOT=%h/.local/share/ikanban/dist/ikanban`、
`IKANBAN_BACKEND=http://127.0.0.1:4096`、`IKANBAN_PORT=8082`（纯 HTTP 形态）。
以系统级服务运行时（`systemctl` 不带 `--user`），取消 unit 里 `User=` /
`WorkingDirectory=` 的注释并调整路径。

**可选 HTTPS**：参照 unit 文件末尾注释另建 `ikanban-proxy-https.service`，追加：

```ini
Environment=IKANBAN_HTTPS_PORT=8443
Environment=IKANBAN_HTTPS_HOST=<对外 IP 或主机名；Tailscale 场景填 auto>
Environment=IKANBAN_TLS_CERT=/path/to/fullchain.crt
Environment=IKANBAN_TLS_KEY=/path/to/private.key
```

Linux 侧 TLS 证书由用户自备（Tailscale ACME、Let's Encrypt 或自签均可），
续期自行安排（cron / systemd timer），仓库不提供 Linux 续期脚本。

不依赖 systemd 的最小入口：`proxy/examples/start-ikanban-linux.sh`（设置好
`IKANBAN_*` 变量后执行）。它不做 Tailscale 就绪等待——绑定 Tailscale IP 时请在
unit 里加 `After=`/`Wants=` tailscaled 或自行预检。

---

## 验证清单

### HTTP 检查（三连 200）

```bash
curl -I http://127.0.0.1:8082/ikanban/                       # ① 入口 → 200
curl -I http://127.0.0.1:8082/ikanban/ikanban-enhancements.js  # ② 增强 JS → 200
curl -I http://127.0.0.1:8082/ikanban/ikanban-enhancements.css # ③ 增强 CSS → 200
```

（代理已运行时 `deploy.sh` 第③步会自动做过一遍；这里从浏览器视角再验。
若第③步时代理未运行，此处即为首次 HTTP 校验。）
启用了 HTTPS 的话，把上面三条换成 `https://<域名或 IP>:8443/ikanban/…` 再来一遍；
另验 `curl -I http://127.0.0.1:8082/` 返回 `302`、`location: /ikanban/`。

### 功能检查（浏览器）

- [ ] 打开入口 URL，出现侧栏；发起新轮次后侧栏 250ms 防抖自动刷新（无需点 `↻`）。
- [ ] 桌面点一条未加载的旧轮次：出现加载提示 → 数秒内定位到主时间线（秒开状态机）；超大历史 15 秒后自动转预览。
- [ ] 手机（或窄窗口）：轮次只读预览可打开，「在时间线中定位」确认后进入完整时间线。
- [ ] 回退过的轮次在侧栏带「已回退」徽章，只显示预览。
- [ ] 右下角 `>_` 按钮能打开终端（PTY 正常连接即 Origin 修正生效）。
- [ ] 解读面板：时间线 / 脑图 / 鱼骨图三视图可切换，子代理可下钻（≤3 层），「分析本轮」出结果；关闭重开命中缓存（IndexedDB）。

### 日志

`IKANBAN_ACCESS_LOG=1`（macOS 模板默认开启）时，访问日志在
`~/.local/state/ikanban/logs/proxy.{out,err}.log`；证书续期日志在同目录
`cert-renew.{out,err}.log`。Linux 下日志走 `journalctl --user -u ikanban-proxy`。

## 回滚

**只回滚前端静态目录**（保留代理）：

```bash
ROOT="${IKANBAN_STATIC_ROOT:-$HOME/.local/share/ikanban/dist}"
mv "$ROOT/ikanban" "$ROOT/ikanban.failed-$(date +%Y%m%d-%H%M%S)"
mv "$ROOT/ikanban.bak-<时间戳>" "$ROOT/ikanban"
```

**暂停代理**：

```bash
# macOS
launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/local.ikanban-web.plist
# Linux
systemctl --user disable --now ikanban-proxy
```

**暂停证书自动续期**（macOS）：

```bash
launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/local.ikanban-cert-renew.plist
```

彻底卸载（含数据 / 日志目录清理）见 `proxy/ROLLBACK.md`。
