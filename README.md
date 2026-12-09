# ikanban-toolkit

<img width="3411" height="1881" alt="image" src="https://github.com/user-attachments/assets/53bfa86e-a00c-413d-983d-e81c09db39e9" />

<img width="3385" height="1858" alt="image" src="https://github.com/user-attachments/assets/a91a56ed-afe0-4d12-bd52-4d7fa9403ef0" />



> **非官方项目**：针对 [iKanban](https://github.com/isomoes/ikanban)（OpenCode V2 web UI）的前端增强与自托管同源代理，基于 MIT 协议的上游 **isomoes/ikanban v0.6.17** 构建；与上游维护者及 OpenCode 官方无隶属关系。

**English summary**: ikanban-toolkit is a non-official, self-hosting toolkit for iKanban (the OpenCode V2 web UI), built on the MIT-licensed upstream `isomoes/ikanban` **v0.6.17** and not affiliated with its maintainers. It has two layers: `patch/` injects a frontend enhancement suite — turn sidebar with auto-refresh, instant old-turn opening on desktop, read-only mobile preview, reverted-turn badge, terminal button, and an interpretation panel (timeline / mindmap / fishbone views, subagent drill-down, cached AI analysis) — into the upstream build via a minimal 3-file patch, while `proxy/` is a single-process Node reverse proxy that serves the enhanced static site and the OpenCode backend from one origin (solving CORS, mixed content and PTY Origin checks), with optional HTTPS and Tailscale certificate renewal. Quick start: clone this repo → `./patch/build.sh` → `./patch/deploy.sh` → start the proxy (details below and in `docs/deployment.md`). Released under the MIT license.

## 功能

架构与请求流向详见 [`docs/architecture.md`](docs/architecture.md)。

| 功能 | 说明 |
|---|---|
| **轮次侧栏 + 自动刷新** | 桌面左侧常驻、移动端底部抽屉；时间线每次派发 `ikanban:turns` 时 250ms 防抖自动重新拉取，新轮次无需手动刷新。 |
| **桌面旧轮次秒开** | 点击未加载轮次先 `loadMore(all: true)` 补齐历史再定位；15 秒状态机，超时自动转预览。 |
| **移动端只读预览** | iPhone/iPad 默认只拉目标附近 1 页（200 条，超长轮次最多 3 页），确认「在时间线中定位」后才执行 load-all。 |
| **已回退轮次徽章** | 侧栏标记「已回退」，桌面直接打开预览、不执行 load-all。 |
| **终端按钮** | 右下角 `>_`，发送 <code>Ctrl + `</code> 触发上游「切换终端」。 |
| **解读面板** | 时间线 / 脑图 / 鱼骨图三视图；子代理任务下钻（最多 3 层）；「分析本轮」AI 分析，结果按轮次缓存于 IndexedDB 并显示费用。 |
| **同源代理 + 证书续期** | `proxy/server.mjs` 单进程反代把静态站点与 OpenCode 后端收拢到同一源（修 CORS / 混合内容 / PTY Origin）；macOS launchd 每周自动续期 Tailscale 证书。 |

## 快速开始（四步）

前置条件：OpenCode V2（含 web UI 的 serve，默认监听 `127.0.0.1:4096`）、[bun](https://bun.sh)、Node ≥ 22、git、rsync。详见 [`docs/deployment.md`](docs/deployment.md)。

### ① clone 本仓库

```bash
git clone https://github.com/vic-liaoge/ikanban-toolkit.git
cd ikanban-toolkit
```

### ② 构建增强前端

```bash
./patch/build.sh
```

克隆上游 `v0.6.17` 标签 → 应用 3 文件补丁 → 注入增强 JS/CSS → `bun run build:web`。

### ③ 部署静态目录

```bash
./patch/deploy.sh
```

把构建产物同步到 `$IKANBAN_STATIC_ROOT/ikanban`（旧版自动备份为 `ikanban.bak-<时间戳>`），并做 HTTP 校验：代理已在运行时三连 `curl` 站点根与增强 JS/CSS；代理未运行（如新装机首次部署，代理在第④步才启动）则改为校验本地部署文件，代理启动后再按验证清单复核。

### ④ 启动同源反代（macOS / Linux 二选一）

**macOS（launchd）** — 模板默认 HTTPS 形态；纯 HTTP 需删 plist 中 4 个 HTTPS 键，且不要安装证书续期服务：

```bash
cd proxy/scripts
sed -i '' "s|%%IKANBAN_HOME%%|$HOME|g" templates/*.template
mkdir -p ~/.local/state/ikanban/logs  # launchd 不会自建 StandardOutPath 目录，缺了 bootstrap 会失败
cp templates/local.ikanban-web.plist ~/Library/LaunchAgents/
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.ikanban-web.plist
```

**Linux（systemd user unit）** — unit 默认指向 `/opt/ikanban-toolkit`，路径不同请同步改 `ExecStart`：

```bash
# unit 的 ExecStart 指向 /opt/ikanban-toolkit：此克隆即部署位置（第①步的克隆用于构建）
sudo git clone https://github.com/vic-liaoge/ikanban-toolkit.git /opt/ikanban-toolkit
cd /opt/ikanban-toolkit
mkdir -p ~/.config/systemd/user
cp proxy/examples/ikanban-proxy.service ~/.config/systemd/user/ikanban-proxy.service
systemctl --user daemon-reload && systemctl --user enable --now ikanban-proxy
```

部署后验证（HTTP 三连 200、功能检查、日志位置）见 [`docs/deployment.md`](docs/deployment.md) 的「验证清单」。

## 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `IKANBAN_STATIC_ROOT` | deploy.sh：`$HOME/.local/share/ikanban/dist`（父目录） | 静态目录；实际站点位于其下的 `ikanban/`。**代理侧必填**，填站点目录本身（`<父目录>/ikanban`） |
| `IKANBAN_URL` | `http://127.0.0.1:8082/ikanban/` | `deploy.sh` 部署后用于 HTTP 校验的站点地址 |
| `IKANBAN_BACKEND` | `http://127.0.0.1:4096` | OpenCode 后端地址 |
| `IKANBAN_PORT` | `8082` | 代理 HTTP 监听端口（绑定 `127.0.0.1`） |
| `IKANBAN_HTTPS_PORT` | 未设 = 不启用 HTTPS | 设置后必须同时提供 `IKANBAN_TLS_CERT` / `IKANBAN_TLS_KEY`，否则代理启动失败 |
| `IKANBAN_HTTPS_HOST` | `127.0.0.1` | HTTPS 监听地址；`auto` = 自动解析本机 Tailscale IP |
| `IKANBAN_ACCESS_LOG` | 未设 = 关闭 | 设为 `1` 输出访问日志 |

代理也可手动运行：`IKANBAN_STATIC_ROOT=… node proxy/server.mjs`（Node ≥ 22）。

## 测试

```bash
npm run test:patch    # node --test patch/test/core.test.mjs（增强脚本纯函数）
npm run test:proxy    # node --test proxy/test/*.test.mjs（assets / https / server / traversal）
```

## 迁移与升级注意

- 上游 iKanban 升级后，`model.ts` / `interaction.ts` 补丁钩子与增强脚本的 **DOM 选择器都需要重新验证**；
- **不要**直接修改 minified 静态文件——更新 `patch/ikanban-v0.6.17.patch`（文件名随上游版本号改名）与增强脚本后重跑 `./patch/build.sh`；
- 手动替换增强脚本会踩 Service Worker precache 陷阱，见 [`patch/README.md`](patch/README.md)。

## 许可与致谢

- 本仓库以 [MIT](LICENSE) 协议发布；
- 上游 [isomoes/ikanban](https://github.com/isomoes/ikanban) 同为 MIT 协议，本项目的增强补丁基于其 v0.6.17 源码构建，感谢上游作者；
- iKanban 是 OpenCode V2 的 web UI，本项目与 OpenCode 官方无关联。
