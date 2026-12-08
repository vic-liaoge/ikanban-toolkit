# patch/ — iKanban v0.6.17 前端增强补丁

功能清单、环境变量、部署形态与升级注意见[根 README](../README.md)与 [`./patch/build.sh`](../docs/architecture.md)；构建：`./patch/build.sh`，部署：`./patch/deploy.sh`。

> **Service Worker 陷阱**：`sw.js` 的 Workbox precache 清单含 `ikanban-enhancements.js` 的 `revision` / `integrity`。手动替换增强脚本而不更新 `sw.js` 时，已注册的 SW / PWA 会继续从缓存提供旧脚本（表现为「侧栏不自动刷新」）。请始终走完整 `build.sh` + `deploy.sh`（构建会重新生成 `sw.js`）；确需手动替换时，在站点目录执行 `md5 -q ikanban-enhancements.js` 与 `openssl dgst -sha256 -binary ikanban-enhancements.js | openssl base64`，把结果同步进 `sw.js` 对应条目，再刷新页面触发 SW 更新。
