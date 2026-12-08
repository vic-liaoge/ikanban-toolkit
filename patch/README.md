# iKanban 旧轮次秒开 + 终端按钮补丁

针对 iKanban **v0.6.17** 的前端增强补丁。构建与部署均支持环境变量自定义，默认使用本机回环地址。

## 功能

- **对话轮次侧栏**：桌面左侧常驻（打开时主区域右移 300px），移动端底部抽屉。
- **轮次自动刷新**：时间线每次发出 `ikanban:turns` 时，侧栏 250ms 防抖后自动重新拉取；新会话第一轮、后续新轮次、回退状态变化都会自动更新，无需手动点 `↻`。
- **桌面旧轮次**：点击未加载的轮次时调用 `loadMore(all: true)` 补齐历史，再定位到主时间线。
  - 0–5 秒：“正在加载历史…”
  - 5–15 秒：“历史较大，仍在加载…”，并提供“改用预览”
  - 15 秒：自动切到预览并 abort 当前加载
- **iPhone/iPad**：默认只拉目标附近 1 页（200 条）做只读预览；超长轮次最多 3 页。
  - 预览显示完整用户原文 + 助手文本/工具摘要。
  - 提供“在时间线中定位”，确认后才执行 load-all。
- **已回退轮次**：侧栏标记“已回退”；桌面直接打开预览，不执行 load-all。
- **终端按钮**：右下角 `>_`，发送 `Ctrl + \`` 触发 iKanban 的“切换终端”。
- 侧栏开合状态保存在 `localStorage`；桌面默认打开，移动端默认关闭。

## 文件

| 文件 | 作用 |
|---|---|
| `ikanban-v0.6.17.patch` | `index.html`、`session/model.ts`、`session/timeline/interaction.ts` 的补丁 |
| `public/ikanban-enhancements-core.js` | 纯函数；构建时内联进主脚本，同时作为旧缓存主脚本的兼容文件部署 |
| `public/ikanban-enhancements.js` | 侧栏、桌面 load-all、移动端预览、终端按钮模板（构建时内联 core） |
| `public/ikanban-enhancements.css` | 侧栏、预览、已回退标记、响应式布局 |
| `scripts/inline-core.mjs` | 构建时把 core 内联进主脚本，避免第二个网络文件 |
| `test/core.test.mjs` | Node 纯函数测试 |
| `package.json` | 仅用于让 Node 把 `public/*.js` 当 ESM 测试；不部署 |
| `build.sh` | 克隆 v0.6.17、应用补丁、安装依赖、构建 |
| `deploy.sh` | 备份当前静态目录、切换新构建、HTTP 校验 |

补丁内容：

1. `index.html` 引入增强 JS/CSS。
2. `model.ts` 暴露 `__ikanbanLoadAll`、`__ikanbanHasMessage`、`__ikanbanSessionBusy`、`__ikanbanRevert`。
3. `interaction.ts` 把当前会话的 `visibleUserMessages` 发布到 `window.__ikanbanTurns[sessionID]`，作为 API 失败时的回退；同时派发 `ikanban:turns` 事件，增强脚本据此自动刷新侧栏。

## 构建

```bash
cd patch
./build.sh /tmp/ikanban-build
```

参数为上游源码工作目录（默认 `/tmp/ikanban-build`）；目录不存在或不是 git 仓库时，脚本会克隆 `isomoes/ikanban` 的 `v0.6.17` 标签。

要求：`bun`（`brew install bun` 或 https://bun.sh）。

构建时会把 `public/ikanban-enhancements-core.js` 内联进主脚本，部署的主脚本是单文件、自包含的；core 仍会部署，作为旧缓存主脚本仍在 `import()` 它时的兼容文件。新主脚本不再请求 core。

测试：

```bash
node --test test/core.test.mjs
```

## 部署

```bash
cd patch
./deploy.sh /tmp/ikanban-build/packages/web/dist
```

环境变量：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `IKANBAN_STATIC_ROOT` | `$HOME/.local/share/ikanban/dist` | 静态目录的父目录；实际站点位于其下的 `ikanban/` |
| `IKANBAN_URL` | `http://127.0.0.1:8082/ikanban/` | 部署后用于 HTTP 校验的站点地址；远端部署或反向代理场景需自行设置 |

脚本会：

1. 把构建产物（排除 `*.map`）放到 `$IKANBAN_STATIC_ROOT/ikanban.new`。
2. 把当前 `ikanban` 改名为 `ikanban.bak-<时间戳>`。
3. 切换 `ikanban.new` 为 `ikanban`。
4. 校验站点根、`ikanban-enhancements.js`、`ikanban-enhancements.css` 返回 200。

脚本只替换静态文件，不重启任何服务；需由你的 Web 服务（或反向代理）直接读取该静态目录。

## 手动替换增强脚本时的 Service Worker 注意

`sw.js` 的 Workbox precache 清单包含 `ikanban-enhancements.js` 的 `revision` 和 `integrity`。如果只替换增强脚本、不更新 `sw.js`，已注册 Service Worker / PWA 会继续从缓存提供旧脚本，表现为“侧栏不自动刷新”。

推荐直接执行完整 `build.sh` + `deploy.sh`，构建会重新生成 `sw.js`。如果必须手动替换：

```bash
cd "$HOME/.local/share/ikanban/dist/ikanban"   # 或 $IKANBAN_STATIC_ROOT/ikanban
md5 -q ikanban-enhancements.js
openssl dgst -sha256 -binary ikanban-enhancements.js | openssl base64
# 把 sw.js 中 ikanban-enhancements.js 条目的 revision / integrity 换成上面的值
```

（`openssl` 命令适用于 macOS / LibreSSL；GNU 环境可改用 `openssl dgst -sha256 -binary ... | base64`。）

然后在浏览器里执行一次 `navigator.serviceWorker.getRegistration().then(r => r?.update())`，或刷新页面等待 SW 更新。

## 回滚

```bash
ROOT="${IKANBAN_STATIC_ROOT:-$HOME/.local/share/ikanban/dist}"
mv "$ROOT/ikanban" "$ROOT/ikanban.failed-$(date +%Y%m%d-%H%M%S)"
mv "$ROOT/ikanban.bak-<时间戳>" "$ROOT/ikanban"
```

## 已知限制

- 桌面点击很老的轮次会一次性补齐该会话剩余历史。若会话有上千条消息（JSON 达数 MB），load-all 在本地部署下通常需要数秒。
- load-all 后，会话指标、Fork 可选范围、上下文用量、搜索范围会基于完整历史；这是数据变完整后的预期行为。
- 移动端预览是只读快照；预览内容不随流式生成更新（侧栏轮次列表会自动刷新）。
- 已回退轮次只能预览，不能定位到主时间线。
- 升级 iKanban 后，`model.ts`/`interaction.ts` 补丁和 DOM 选择器需要重新检查；不要直接改 minified 静态文件。
- Service Worker 可能缓存旧页面：部署后首次打开建议刷新一次；仍看到旧界面时再刷新一次或清站点缓存。

## 安全

- 增强脚本从同源 `localStorage` 的 `ikanban.v2.global.dat:server` 读取服务器地址和 Basic Auth 密码，仅用于同源 `/api` 请求。
- 不打印、不上传凭据；补丁不修改 OpenCode 的认证配置。
- 预览消息只用 `textContent` 渲染，不执行消息里的 HTML。
