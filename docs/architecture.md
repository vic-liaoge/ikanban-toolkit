# 架构

ikanban-toolkit 由两层组成：

- **`patch/`** — 针对上游 iKanban（OpenCode V2 web UI）**v0.6.17** 的前端增强补丁，经构建注入上游产物；
- **`proxy/`** — 一个单进程 Node 反向代理，把增强后的静态站点与 OpenCode 后端收拢到**同一个源**下。

```
客户端（浏览器 / PWA / iPhone 主屏幕）
    │  http://<host>:8082/ikanban/   （或 https://<host>:8443，可选 TLS）
    ▼
┌─────────────────────────────────────────────┐
│ proxy/server.mjs（Node ≥22，单进程）          │
│                                             │
│  /ikanban/*   → IKANBAN_STATIC_ROOT 静态目录 │
│  /            → 302 跳转 /ikanban/          │
│  其余（/api…） → 反代 IKANBAN_BACKEND        │
│  WebSocket    → upgrade 透传（修正 Origin）  │
└─────────────────────────────────────────────┘
    │                        │
    │ 静态文件               │ http://127.0.0.1:4096
    ▼                        ▼
IKANBAN_STATIC_ROOT    OpenCode 后端（serve）
ikanban/dist/ikanban    （OpenCode V2 web UI API）
```

## 同源设计：为什么需要这个代理

增强脚本与上游 UI 的 API 调用都走 `fetch` / WebSocket。若把静态站点和 OpenCode
后端分开部署（例如站点 `https://a.example`、后端 `http://127.0.0.1:4096`），会遇到：

1. **CORS**：浏览器拒绝跨源 API 请求，或要求后端逐个放行响应头；
2. **混合内容**：HTTPS 页面里的 `http://` API 请求被浏览器直接阻断；
3. **Origin 校验**：OpenCode 对 PTY 相关端点校验请求 `Origin`，跨源部署下终端无法连接。

单进程反代把三者一并解决：浏览器只看到一个源，静态文件由代理直接吐出，
其余路径（`/api` 等）原样转发到 `IKANBAN_BACKEND`（默认 `http://127.0.0.1:4096`），
WebSocket `upgrade` 请求按同样的规则透传。

### PTY Origin 修正

OpenCode 要求 PTY 的 connect-token / WebSocket connect 请求携带**同源浏览器的
`Origin`**。经代理访问时，请求本身就是从同源 UI 发出的、且代理是唯一入口，
因此代理对这两个端点**删除 `Origin` 头**后再转发，让上游按「无 Origin」处理：

- HTTP：`/api/(experimental/persistent-pty|pty)/<id>/connect-token` → `delete headers.origin`
- upgrade：`/api/(experimental/persistent-pty|pty)/<id>/connect` → 同样删除

（见 `proxy/server.mjs` 中 `proxyRequest` / `proxyUpgrade` 的注释与正则。）
其余请求的 `Origin` 原样保留，行为与直连一致。

## 路由与端口

| 入口 | 默认 | 说明 |
|---|---|---|
| HTTP | `127.0.0.1:8082`（`IKANBAN_PORT`） | 始终启用，绑定 loopback |
| HTTPS | `8443`（`IKANBAN_HTTPS_PORT`） | 可选；需同时提供 `IKANBAN_TLS_CERT` / `IKANBAN_TLS_KEY` |
| 后端 | `http://127.0.0.1:4096`（`IKANBAN_BACKEND`） | OpenCode serve |
| 静态根 | `IKANBAN_STATIC_ROOT`（必填） | `patch/deploy.sh` 的输出目录 |

HTTPS 监听地址由 `IKANBAN_HTTPS_HOST` 决定；设为 `auto` 时代理调用
`tailscale ip -4/-6` 自动解析本机 Tailscale 地址（找不到则回退 `127.0.0.1`）。
典型部署形态见 `docs/deployment.md`：tailnet HTTPS 入口、或纯内网 HTTP 入口。

## patch/：三文件补丁 + 注入式增强

`patch/ikanban-v0.6.17.patch` 只改上游 **3 个文件**，都是「打洞」性质的最小改动：

| 上游文件 | 改动 | 目的 |
|---|---|---|
| `packages/web/index.html` | `<head>` 里追加一行 `<link>` + 一行 `<script defer>` | 让构建产物加载增强 JS/CSS |
| `packages/web/src/session/model.ts` | 暴露 `__ikanbanLoadAll` / `__ikanbanHasMessage` / `__ikanbanSessionBusy` / `__ikanbanRevert` 到 `window` | 增强脚本需要的能力钩子（load-all、消息存在性、会话忙闲、回退状态） |
| `packages/web/src/session/timeline/interaction.ts` | 把当前会话的 `visibleUserMessages` 发布到 `window.__ikanbanTurns[sessionID]`，并派发 `ikanban:turns` 事件 | 轮次列表的数据源与自动刷新信号；API 失败时的回退 |

补丁刻意不包含任何功能实现——全部功能都在外部增强脚本里，升级 / 重验时改动面最小。

增强脚本本体（`patch/public/`）：

| 文件 | 作用 |
|---|---|
| `ikanban-enhancements-core.js` | 纯函数（DOM 之外可单测）。构建时由 `scripts/inline-core.mjs` 内联进主脚本；同时部署一份，作为仍在缓存中的旧主脚本 `import()` 它时的兼容文件 |
| `ikanban-enhancements.js` | 侧栏、load-all 状态机、移动端预览、终端按钮、解读面板（单文件、自包含） |
| `ikanban-enhancements.css` | 侧栏、预览、徽章、解读面板与响应式布局 |

上游的 Service Worker（`sw.js`，Workbox precache）会在构建时把增强 JS/CSS
一并纳入预缓存，因此**必须走完整 `build.sh` 流程**，不能只手替换单个静态文件
（`revision`/`integrity` 会失配，详见 `patch/README.md`）。

## 增强功能清单

- **轮次侧栏**：桌面左侧常驻（打开时主区域右移），移动端底部抽屉；开合状态记在 `localStorage`。
- **轮次自动刷新**：时间线每次派发 `ikanban:turns` 时，侧栏 250ms 防抖后自动重新拉取——新会话第一轮、后续新轮次、回退状态变化都无需手动刷新。
- **桌面旧轮次秒开**：点击未加载的轮次时调用 `loadMore(all: true)` 补齐历史再定位，带 15 秒状态机：
  - 0–5 秒：「正在加载历史…」
  - 5–15 秒：「历史较大，仍在加载…」+「改用预览」
  - 15 秒：自动切换到预览并 abort 当前加载
- **移动端只读预览**：iPhone/iPad 默认只拉目标附近 1 页（200 条），超长轮次最多 3 页；显示完整用户原文 + 助手文本/工具摘要，确认「在时间线中定位」后才执行 load-all。
- **已回退轮次徽章**：侧栏标记「已回退」，桌面直接打开预览、不执行 load-all。
- **终端按钮**：右下角 `>_`，发送 `Ctrl + \`` 触发上游「切换终端」（依赖上文 PTY Origin 修正）。
- **解读面板**：对任意轮次生成解读——
  - 三视图：时间线 / 脑图 / 鱼骨图；
  - 子代理任务下钻（最多 3 层）；
  - 「分析本轮」AI 分析：结果按轮次键值缓存在 IndexedDB（库名 `ikanban-interpretation`），重复打开直接命中并显示费用；
  - 长会话保护：超长轮次跳过自动分析并给出提示，避免一次性请求过大。

## 版本双轨约定

本仓库有两条独立的版本线：

| 版本线 | 载体 | 当前值 | 变更时机 |
|---|---|---|---|
| **增强版本（semver）** | 根 `package.json` `version`、`CHANGELOG.md` | `0.1.0` | 本仓库任何功能 / 修复 / 破坏性变更，遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/) |
| **上游版本** | `patch/build.sh` 的 `VERSION`、`patch/ikanban-v0.6.17.patch` 文件名 | `v0.6.17` | 仅在重新适配新上游时变更；补丁文件名随上游版本号改名 |

两者在 CHANGELOG 顶部交叉标注：每个增强版本注明「针对上游 vX.Y.Z 验证」。
上游 iKanban 升级后，`model.ts` / `interaction.ts` 补丁与 DOM 选择器都需要
重新验证——**不要**直接修改 minified 静态文件，而是更新补丁与增强脚本后重跑
`build.sh`。
