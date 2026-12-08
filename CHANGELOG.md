# Changelog

本文件记录 ikanban-toolkit 的显著变更。格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/)，
版本号遵循语义化版本（[SemVer](https://semver.org/lang/zh-CN/)）。

## [0.1.0] — 2026-12-08

首个公开发布。针对上游 iKanban **v0.6.17** 验证（补丁与增强行为均基于该版本；
上游升级后需重新验证，见 README「迁移与升级注意」）。

### 新增

前端增强（`patch/`，经 `build.sh` 注入上游构建产物）：

- **轮次侧栏**：会话轮次列表侧栏，开合状态经 localStorage 记忆；新轮次
  自动刷新（250ms 防抖）；桌面端点最老轮次 ≤3s 定位。
- **秒开**：Service Worker + 预取缓存，冷启动秒级可用。
- **移动端预览**：移动端轮次预览秒开，支持「在时间线中定位」确认流程
  （只读预览）。
- **已回退标记**：已回退轮次徽章 + 只预览模式。
- **终端按钮**：`>_` 终端入口按钮。
- **解读面板**：三视图（时间线 / 脑图 / 鱼骨图）、子代理下钻（≤3 层）、
  「分析本轮」缓存命中与费用显示、AI 分析。

代理层（`proxy/`）：

- **同源反代**：`server.mjs` 单进程反代（HTTP 8082 / HTTPS 8443），转发
  OpenCode 后端（默认 `127.0.0.1:4096`），修正 PTY/WebSocket Origin，
  解决 CORS / 混合内容问题。
- **证书续期**：`scripts/renew-cert.sh` + macOS launchd 定时续期
  （Tailscale ACME）；Linux 侧证书续期由用户自行安排。

### 部署

- `patch/build.sh`：克隆上游 v0.6.17 → 应用补丁 → 注入增强脚本 → 构建。
- `patch/deploy.sh`：原子切换静态目录（旧版自动 `.bak` 备份）+ 三连
  `curl -I` 验证。
- macOS launchd 模板与 Linux systemd unit 见 `proxy/scripts/templates/`、
  `proxy/examples/`。
